import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import type * as React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import { ArrowLeft, Hexagon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { resolvePageTab } from "@/lib/ui/page-tabs";
import { buildMissionTabs } from "./_tabs";
import { Inspector, InspectorField, InspectorGroup, InspectorEmpty } from "@/components/ui/inspector";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { offerRecordWorkspaceSwitch } from "@/components/workspaces/linked-record-workspace";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { AerialImageryPanel } from "@/components/aerial/aerial-imagery-panel";
import { AerialEvidencePackageCreator } from "@/components/aerial/aerial-evidence-package-creator";
import { AerialMissionMap } from "@/components/aerial/aerial-mission-map";
import { AerialMissionStatusEditor } from "@/components/aerial/aerial-mission-status-editor";
import { AerialProcessingFreshness } from "@/components/aerial/aerial-processing-freshness";
import { FlightPlanEditor } from "@/components/aerial/flight-plan-editor";
import { AerialProcessingJobsPanel } from "@/components/aerial/aerial-processing-jobs-panel";
import { AerialProcessingRequestForm } from "@/components/aerial/aerial-processing-request";
import { MissionDetailsEditor } from "@/components/aerial/mission-details-editor";
import { isAoiPolygonGeoJson } from "@/lib/aerial/aoi-polygon";
import {
  aerialMissionStatusTone,
  aerialPackageStatusTone,
  aerialVerificationReadinessTone,
  buildAerialProjectPosture,
  describeAerialProcessingRequestSurface,
  describeAerialProjectPosture,
  formatAerialMissionStatusLabel,
  formatAerialMissionTypeLabel,
  formatAerialPackageStatusLabel,
  formatAerialVerificationReadinessLabel,
  resolveAerialProcessingSilenceMinutes,
  summarizeAerialEvidenceAttachmentReadiness,
  summarizeAerialMissionPackagePosture,
  summarizeAerialMissionProcessingPosture,
  summarizeAerialProcessingJob,
  type AerialMissionStatus,
  type AerialPackageStatus,
  type AerialVerificationReadiness,
} from "@/lib/aerial/catalog";
import {
  describeAerialProcessingAvailability,
  isAerialProcessingWorkerConfigured,
} from "@/lib/aerial/processing-availability";
import { loadAerialArtifactCustodyForMission, loadAerialProcessingJobsForMission, loadAerialProjectPosture } from "@/lib/aerial/queries";
import { loadAerialOrthoPreview, type AerialOrthoPreviewResult } from "@/lib/aerial/ortho-preview";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, UTC_TIME_ZONE, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { PlanningContextStrip } from "@/components/projects/planning-context-strip";
import { resolvePlanningContext, withPlanningContext } from "@/lib/projects/planning-context";
import { isUuid } from "@/lib/uuid";

type PackageRow = {
  id: string;
  title: string;
  package_type: string;
  status: AerialPackageStatus;
  verification_readiness: AerialVerificationReadiness;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

type AerialMissionDetailPageProps = {
  params: Promise<{ missionId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function AerialMissionDetailPage({ params, searchParams }: AerialMissionDetailPageProps) {
  const { missionId } = await params;
  if (!isUuid(missionId)) notFound();
  const query = searchParams ? await searchParams : {};
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/sign-in?next=/aerial/missions/${missionId}`);
  }

  const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership?.workspace_id) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Aerial operations"
        title="Workspace access required"
        description="A mission record belongs to the workspace that planned it. You are signed in, but this account is not in a workspace yet, so there is no mission here to open."
      />
    );
  }

  const workspaceId = membership.workspace_id;
  const workspaceCalendar = verifiedCalendar(await loadWorkspaceCalendar(supabase, workspaceId));
  const timeZone = workspaceCalendar?.timeZone ?? UTC_TIME_ZONE;

  const { data: mission, error: missionErr } = await supabase
    .from("aerial_missions")
    .select(
      "id, workspace_id, project_id, title, status, mission_type, geography_label, collected_at, notes, aoi_geojson, created_at, updated_at, projects:projects!aerial_missions_project_id_fkey(id, name)"
    )
    .eq("id", missionId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  // A FAILED READ IS NOT A MISSING MISSION. These were one branch, so a database
  // error on `aerial_missions` rendered the 404 page — telling an operator their
  // mission does not exist when OpenPlan had simply failed to look. That is the
  // same class of untruth this page's processing and package sections were
  // rewritten to avoid, and it is the loudest instance of it: the operator's
  // next move is to re-create work that is still there.
  if (missionErr) {
    return (
      <div className="mx-auto w-full max-w-2xl px-6 py-12">
        <StateBlock
          tone="danger"
          titleAs="h1"
          title="Mission record unavailable"
          description={`The database refused the query for this mission: ${
            missionErr.message ?? "no reason was returned"
          }. This is not the same as the mission not existing. OpenPlan cannot tell you either way right now, so do not treat this page as evidence the record is gone.`}
        />
        <div className="mt-4">
          <Button asChild variant="outline">
            <Link href="/aerial">
              <ArrowLeft className="h-4 w-4" />
              Back to Aerial imagery
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!mission) return offerRecordWorkspaceSwitch("aerial_missions", missionId, user.id, workspaceId);

  const project = Array.isArray(mission.projects) ? mission.projects[0] : mission.projects;
  const planningContext = resolvePlanningContext(query.projectId, project);
  // Cached project posture now lives in the aerial-owned aerial_project_posture
  // table (not a column on projects).
  const { posture: projectAerialPosture, updatedAt: projectAerialPostureUpdatedAt } = mission.project_id
    ? await loadAerialProjectPosture(supabase, mission.project_id)
    : { posture: null, updatedAt: null };
  const projectAerialPostureDetail = projectAerialPosture
    ? describeAerialProjectPosture(projectAerialPosture)
    : null;
  const hasAoi = isAoiPolygonGeoJson(mission.aoi_geojson);
  const aoiVertexCount = hasAoi
    ? Math.max(0, (mission.aoi_geojson as { coordinates: [number, number][][] }).coordinates[0].length - 1)
    : 0;

  // Every read below this point is collected rather than swallowed: a query that
  // failed may not be rendered as an answer. See src/lib/ui/read-failures.ts.
  const reads = new ReadFailureLog();

  const packagesResult = await readEveryPageAsResult<PackageRow>(
    (from, to) => supabase
      .from("aerial_evidence_packages")
      .select("id, title, package_type, status, verification_readiness, notes, updated_at, created_at")
      .eq("workspace_id", workspaceId)
      .eq("mission_id", missionId)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
    "Could not read all evidence packages for this mission."
  );

  const packagesUnreadable = reads.check("evidence packages for this mission", packagesResult);
  const packages = packagesResult.data ?? [];

  const posture = buildAerialProjectPosture(
    [{ status: mission.status }],
    packages.map((p) => ({ status: p.status, verification_readiness: p.verification_readiness }))
  );
  const packagePosture = summarizeAerialMissionPackagePosture(packages);
  const attachmentSummary = summarizeAerialEvidenceAttachmentReadiness({
    missionTitle: mission.title,
    missionStatus: mission.status,
    missionType: mission.mission_type,
    hasProjectLink: Boolean(project?.id),
    hasAoi,
    packages,
  });
  const postureDescription = describeAerialProjectPosture(posture);
  // Read on the server, from the same condition the dispatch route decides on,
  // so this page cannot tell a configured deployment that its worker is a
  // future release. See src/lib/aerial/processing-availability.ts.
  const workerConfigured = isAerialProcessingWorkerConfigured();
  const unconfiguredNotice = describeAerialProcessingAvailability(false);
  const canRequestProcessing = workerConfigured && !isReadOnlyWorkspaceRole(membership.role);
  const processingSurface = describeAerialProcessingRequestSurface({
    workerConfigured,
    canRequest: canRequestProcessing,
  });

  // ── Imagery processing jobs ────────────────────────────────────────────
  // `aerial_processing_jobs` has been written by the dispatch route and the
  // processing callback since 20260721000001 and read back by nothing. An
  // operator who dispatched a flight saw a page that rendered as though it had
  // never happened.
  const renderedAt = new Date();
  const silenceMinutes = resolveAerialProcessingSilenceMinutes(
    process.env.OPENPLAN_AERIAL_PROCESSING_SILENCE_MINUTES
  );
  const {
    jobs: processingJobs,
    unreadableReason: processingJobsUnreadable,
    truncated: processingJobsTruncated,
  } = await loadAerialProcessingJobsForMission(supabase, { workspaceId, missionId });

  /*
    WHAT OPENPLAN ACTUALLY HOLDS for each of those jobs.

    This loader was written alongside the custody engine and had NO CALLER — so
    the bytes were being fetched, hashed and stored, and no planner could see
    that any of it had happened, or that an orthomosaic's vendor link had lapsed
    with nothing held behind it. Meanwhile the panel carried a standing sentence
    saying "OpenPlan records the list, not the files", which the custody work had
    just made false.

    Read separately from the jobs rather than joined, so a failure here degrades
    to "we could not establish what is held" instead of taking the whole job
    list down with it. Those are different sentences and the panel says both.
  */
  const { byProcessingJobId: custodyByJobId, unreadableReason: custodyUnreadable } =
    await loadAerialArtifactCustodyForMission(supabase, missionId);

  /*
    THE ORTHOMOSAIC PREVIEW THE MAP MAY DRAW — decided on the server, once.

    The custody row is read with the USER client (the member SELECT policy is
    the access control), and only the storage URL is signed with the service
    role. The loader answers with a preview or a typed refusal whose sentence
    the map renders verbatim: "no preview", "not held", and "held but the
    worker reported no georeferencing" are three different facts and a blank
    map would flatten all of them into nothing. A deployment without a
    service-role key cannot sign display links; that is stated, not blanked.
  */
  let orthoPreview: AerialOrthoPreviewResult;
  try {
    orthoPreview = await loadAerialOrthoPreview({
      supabase,
      signer: createServiceRoleClient(),
      missionId,
    });
  } catch {
    orthoPreview = {
      status: "unreadable",
      detail:
        "This deployment could not mint a display link for held imagery, so the map cannot draw the preview. The stored imagery records below are unaffected, and whoever runs this OpenPlan can fix the deployment setting behind it.",
      operatorDetail:
        "The Supabase service-role key is not configured on this deployment, so signed display links cannot be minted.",
    };
  }
  const previewNotice = orthoPreview.status === "ready"
    ? null
    : orthoPreview.status === "refused" && orthoPreview.reason === "no_preview_artifact" &&
        !processingJobsUnreadable && processingJobs.length === 0 && !packagesUnreadable && packages.length === 0
      ? "No imagery processed yet."
      : orthoPreview.detail;
  const processingJobSummaries = processingJobs.map((job) =>
    summarizeAerialProcessingJob(job, { now: renderedAt, silenceMinutes })
  );
  const processingPosture = summarizeAerialMissionProcessingPosture(processingJobSummaries);

  const attachmentSummaryTone =
    attachmentSummary.readiness === "ready"
      ? "success"
      : attachmentSummary.readiness === "needs_source_context"
        ? "warning"
        : "neutral";

  const columns: Array<DataTableColumn<PackageRow>> = [
    { id: "title", header: "Package", cell: (row) => row.title },
    { id: "type", header: "Type", cell: (row) => row.package_type },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={aerialPackageStatusTone(row.status)}>
          {formatAerialPackageStatusLabel(row.status)}
        </StatusBadge>
      ),
    },
    {
      id: "verification",
      header: "Verification",
      cell: (row) => (
        <StatusBadge tone={aerialVerificationReadinessTone(row.verification_readiness)}>
          {formatAerialVerificationReadinessLabel(row.verification_readiness)}
        </StatusBadge>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      align: "right",
      cell: (row) => formatWorkDeadlineDate(row.updated_at, timeZone) ?? "—",
    },
  ];

  // Every number in the two groups below is derived from the evidence-package
  // read. If that read failed, "0 ready · 0 total" is not a small inaccuracy —
  // it is the page stating a finding it does not have.
  const evidenceChain = (
    <Inspector
      title="Evidence chain"
      subtitle={
        packagesUnreadable
          ? (reads.describe() ?? "Some of this page could not be read.")
          : (postureDescription ??
            "Once packages are recorded and marked ready, their verification chain will summarize here.")
      }
    >
      {packagesUnreadable ? (
        <InspectorGroup label="This mission only">
          <InspectorEmpty
            title="Evidence packages unavailable"
            description="Package counts, verification state, and attachment readiness are all derived from that read, so none of them are shown. They are unavailable, not zero."
          />
        </InspectorGroup>
      ) : (
        <>
      <InspectorGroup label="This mission only">
        <InspectorField
          label="Packages recorded"
          value={`${posture.readyPackageCount} ready · ${packages.length} total`}
          hint={packagePosture.attachmentReadyLabel}
        />
        <InspectorField
          label="Verification"
          value={
            <StatusBadge
              tone={aerialVerificationReadinessTone(
                posture.verificationReadiness === "none" ? "pending" : posture.verificationReadiness
              )}
            >
              {formatAerialVerificationReadinessLabel(posture.verificationReadiness)}
            </StatusBadge>
          }
        />
      </InspectorGroup>

      <InspectorGroup label="Attachment readiness">
        <InspectorField
          label="Project / grant / report"
          // The longest label here ("Ready for project/report/grant attachment")
          // ran past the column edge on one line.
          value={
            <StatusBadge tone={attachmentSummaryTone} className="max-w-full whitespace-normal text-left">
              {attachmentSummary.label}
            </StatusBadge>
          }
          hint={attachmentSummary.detail}
        />
        <InspectorField
          label="Source context"
          value={`${attachmentSummary.sourceContextPackageCount}/${Math.max(attachmentSummary.attachmentReadyPackageCount, packages.length)} source-backed`}
          hint={attachmentSummary.sourceContext}
        />
        {attachmentSummary.blockers.length > 0 ? (
          <div className="rounded-md border border-[color:var(--line)] bg-background/60 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Before attaching downstream</p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {attachmentSummary.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </InspectorGroup>
        </>
      )}

      <InspectorGroup label="Processing jobs">
        {processingJobsUnreadable ? (
          <InspectorEmpty
            title="Processing jobs unavailable"
            description="OpenPlan cannot say whether this mission has jobs running. Do not read the absence of a job as evidence that nothing was dispatched."
          />
        ) : processingPosture.jobCount === 0 ? (
          <InspectorEmpty
            title="No processing requests"
            description="No imagery has been sent to a processing worker for this mission."
          />
        ) : (
          <>
            <InspectorField
              label="Jobs recorded"
              // The list is capped, so "total" is only true when the read was
              // not truncated. Every count beside it describes the shown page.
              value={
                processingJobsTruncated
                  ? `${processingPosture.jobCount} most recent`
                  : `${processingPosture.jobCount} total`
              }
              hint={`${processingPosture.succeededCount} succeeded · ${processingPosture.failedCount} failed · ${processingPosture.canceledCount} canceled${
                processingJobsTruncated
                  ? `, across the ${processingPosture.jobCount} shown. This mission has more jobs than that, so these are not totals for the mission.`
                  : ""
              }`}
            />
            <InspectorField
              label="Still open"
              value={
                <StatusBadge tone={processingPosture.tone}>{processingPosture.label}</StatusBadge>
              }
              hint={
                processingPosture.silentCount > 0
                  ? `${processingPosture.silentCount} job${processingPosture.silentCount === 1 ? " has" : "s have"} sent no callback inside this deployment's ${silenceMinutes}-minute reporting window. That is silence, not a verdict. The work may still be running on the worker.`
                  : "OpenPlan learns a job's state only from worker callbacks; it never polls."
              }
            />
          </>
        )}
      </InspectorGroup>

      <InspectorGroup label="Linked project">
        {project ? (
          <InspectorField
            label="Project"
            value={
              <Link
                href={`/projects/${project.id}`}
                className="text-sky-400 hover:underline"
              >
                {project.name}
              </Link>
            }
            hint="When a package here becomes ready, the project's aerial summary updates too."
          />
        ) : (
          <InspectorEmpty
            title="No project link"
            description="A mission with no project attached cannot feed anything back to the RTP or a grant."
          />
        )}
      </InspectorGroup>

      {project ? (
        <InspectorGroup label="Project aerial summary (saved)">
          {projectAerialPosture ? (
            <>
              <InspectorField
                label="Roll-up"
                value={`${projectAerialPosture.readyPackageCount} ready · ${projectAerialPosture.missionCount} mission${projectAerialPosture.missionCount === 1 ? "" : "s"}`}
                hint={projectAerialPostureDetail ?? undefined}
              />
              <InspectorField
                label="Verification"
                value={
                  <StatusBadge
                    tone={aerialVerificationReadinessTone(
                      projectAerialPosture.verificationReadiness === "none"
                        ? "pending"
                        : projectAerialPosture.verificationReadiness
                    )}
                  >
                    {formatAerialVerificationReadinessLabel(projectAerialPosture.verificationReadiness)}
                  </StatusBadge>
                }
              />
              <InspectorField
                label="Summary updated"
                value={formatWorkspaceRecordTime(projectAerialPostureUpdatedAt, workspaceCalendar)}
                hint="Saved on the project and refreshed when a mission is logged, a mission's status changes, or an evidence package changes."
              />
            </>
          ) : (
            <InspectorEmpty
              title="Project evidence status pending"
              description="Will populate the next time a mission is logged for this project, a mission's status changes, or an evidence package changes. This mission predates that writeback."
            />
          )}
        </InspectorGroup>
      ) : null}

      <InspectorGroup label="Timing">
        <InspectorField label="Collected" value={formatWorkDeadlineDate(mission.collected_at, timeZone) ?? "—"} />
        <InspectorField label="Created" value={formatWorkDeadlineDate(mission.created_at, timeZone) ?? "—"} />
        <InspectorField label="Updated" value={formatWorkDeadlineDate(mission.updated_at, timeZone) ?? "—"} />
      </InspectorGroup>

      {mission.notes ? (
        <InspectorGroup label="Mission notes">
          <p className="text-xs text-muted-foreground whitespace-pre-wrap">{mission.notes}</p>
        </InspectorGroup>
      ) : null}
    </Inspector>
  );

  const missionTabs = buildMissionTabs({
    map: { orthoPreview: orthoPreview.status === "unreadable", packages: packagesUnreadable },
    processing: { jobs: Boolean(processingJobsUnreadable), custody: Boolean(custodyUnreadable) },
    evidence: { packages: packagesUnreadable },
  });
  const activeTab = resolvePageTab(
    missionTabs,
    typeof query.tab === "string" ? query.tab : undefined,
    "map"
  );
  const canWrite = !isReadOnlyWorkspaceRole(membership.role);

  return (
    <section className="module-page space-y-6" aria-label={`Aerial mission ${mission.title}`}>
      <CartographicSurfaceWide />
      <PlanningContextStrip context={planningContext} />
      <RecordHubHeader
        parentHref="/aerial"
        parentLabel="Aerial imagery"
        title={mission.title}
        status={
          <>
            {canWrite ? (
              <AerialMissionStatusEditor missionId={mission.id} currentStatus={mission.status as AerialMissionStatus} />
            ) : (
              <StatusBadge tone={aerialMissionStatusTone(mission.status as AerialMissionStatus)}>
                {formatAerialMissionStatusLabel(mission.status)}
              </StatusBadge>
            )}
            {canWrite ? (
              <MissionDetailsEditor
                missionId={mission.id}
                details={{ title: mission.title, geographyLabel: mission.geography_label, notes: mission.notes }}
              />
            ) : null}
            <span className="text-xs text-muted-foreground">
              {formatAerialMissionTypeLabel(mission.mission_type)}
              {mission.geography_label ? ` · ${mission.geography_label}` : null}
            </span>
          </>
        }
      />

      <PageTabNav
        tabs={missionTabs}
        activeKey={activeTab}
        basePath={`/aerial/missions/${mission.id}`}
        searchParams={query}
        ariaLabel="Mission sections"
      />

      <PageTabPanel tabKey="map" active={activeTab === "map"}>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <div className="min-w-0 space-y-3">
            <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
              The area to fly, the processed imagery and each photo that carries its own GPS position. Imagery without one
              is listed, never guessed onto the map.
            </p>
            <AerialMissionMap
              missionId={mission.id}
              mapClassName="h-[max(20rem,min(68svh,46rem))]"
              aoi={mission.aoi_geojson ?? null}
              preview={
                orthoPreview.status === "ready"
                  ? {
                      custodyId: orthoPreview.custodyId,
                      url: orthoPreview.url,
                      bounds: orthoPreview.bounds,
                      crs: orthoPreview.crs,
                      pixelSizeM: orthoPreview.pixelSizeM,
                    }
                  : null
              }
              previewNotice={previewNotice}
              previewNoticeDetail={
                orthoPreview.status === "unreadable" ? (orthoPreview.operatorDetail ?? null) : null
              }
            />
          </div>
          {evidenceChain}
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="plan" active={activeTab === "plan"} className="space-y-8">
        {canWrite ? (
          <MissionSection
            id="aerial-mission-authoring"
            title="Mission area"
            // The old "Export DJI JSON" perimeter export that lived here is
            // superseded by the flight plan below, which exports the survey grid.
            description="Draw the area the flight plan below will cover."
            trailing={
              <StatusBadge tone={hasAoi ? "success" : "neutral"}>
                {hasAoi ? `${aoiVertexCount}-point area` : "No area drawn yet"}
              </StatusBadge>
            }
          >
            <Button asChild>
              <Link
                href={withPlanningContext(
                  `/aerial/missions/${mission.id}/edit`,
                  planningContext.status === "active" ? planningContext.project.id : null
                )}
              >
                <Hexagon className="h-4 w-4" />
                {hasAoi ? "Edit area" : "Draw area"}
              </Link>
            </Button>
          </MissionSection>
        ) : null}
        <MissionSection
          id="aerial-mission-flight-plan"
          title="Flight plan"
          description={canWrite ? "Set the camera, ground resolution or altitude, overlap, speed and margin for this area. Generate the grid, check every assumption, save it, then export it for DJI Pilot 2, Litchi or any GIS." : undefined}
        >
          <FlightPlanEditor
            key={mission.id}
            missionId={mission.id}
            missionTitle={mission.title}
            projectId={project?.id}
            aoiGeojson={mission.aoi_geojson ?? null}
            canEdit={canWrite}
          />
        </MissionSection>
      </PageTabPanel>

      <PageTabPanel tabKey="photos" active={activeTab === "photos"}>
        <AerialImageryPanel missionId={mission.id} canWrite={canWrite} />
      </PageTabPanel>

      <PageTabPanel tabKey="processing" active={activeTab === "processing"}>
        <MissionSection
          id="aerial-mission-processing"
          title="Processing"
          description={
            processingJobsTruncated
              ? `The ${processingPosture.jobCount} most recent processing jobs for this mission, as the worker last reported them. Older jobs are not shown. OpenPlan cannot ask the worker for news, so a job moves on only when the worker reports back.`
              : "Every processing job sent for this mission, as the worker last reported it. OpenPlan cannot ask the worker for news, so a job moves on only when the worker reports back."
          }
          // "No processing jobs" is an answer, and a failed read is not one.
          trailing={
            processingJobsUnreadable ? (
              <StatusBadge tone="danger">Unavailable</StatusBadge>
            ) : (
              <StatusBadge tone={processingPosture.tone}>{processingPosture.label}</StatusBadge>
            )
          }
        >
          {workerConfigured ? (
            <StateBlock
              title={processingSurface.title}
              description={processingSurface.description}
              tone={processingSurface.tone === "info" ? "info" : "neutral"}
              compact
            />
          ) : (
            <StateBlock title={unconfiguredNotice.title} description={unconfiguredNotice.description} tone="info" compact />
          )}
          {canRequestProcessing ? <AerialProcessingRequestForm missionId={mission.id} /> : null}
          <AerialProcessingFreshness renderedAt={renderedAt.toISOString()} hasOpenJob={processingPosture.hasOpenJob} />
          <AerialProcessingJobsPanel
            jobs={processingJobs}
            summaries={processingJobSummaries}
            now={renderedAt}
            unreadableReason={processingJobsUnreadable}
            custodyByJobId={custodyByJobId}
            custodyUnreadableReason={custodyUnreadable}
            truncated={processingJobsTruncated}
          />
        </MissionSection>
      </PageTabPanel>

      <PageTabPanel tabKey="evidence" active={activeTab === "evidence"}>
        <MissionSection
          id="aerial-mission-packages"
          title="Evidence packages"
          description="Each package is one processed output (orthophotos, models, surfaces, QA bundles) with its status, whether it is ready to verify, and whether it is attached to a report."
          trailing={
            packagesUnreadable ? (
              <StatusBadge tone="danger">Unavailable</StatusBadge>
            ) : (
              <StatusBadge tone={packagePosture.attachmentReady ? "success" : packagePosture.tone}>
                {packagePosture.attachmentReadyLabel}
              </StatusBadge>
            )
          }
        >
          {packagesUnreadable ? (
            // Narrower than `reads.describe()` on purpose: this notice stands in
            // for one list, so it says what an empty list would not mean.
            <ReadFailureNotice
              reads={reads}
              title="Evidence packages unavailable"
              description="An empty list here would not mean this mission has no packages. The query failed, so OpenPlan cannot say either way."
            />
          ) : (
            <DataTable<PackageRow>
              columns={columns}
              rows={packages}
              getRowId={(row) => row.id}
              density="compact"
              emptyState={
                <EmptyState
                  title="No evidence packages"
                  description="Finished processing adds a package here."
                />
              }
            />
          )}
          {canWrite && !packagesUnreadable ? (
            <AerialEvidencePackageCreator
              missionOptions={[{ id: mission.id, title: mission.title }]}
              defaultMissionId={mission.id}
            />
          ) : null}
        </MissionSection>
      </PageTabPanel>
    </section>
  );
}

/** One section of a mission tab: a heading, one sentence, and its content. Not a card. */
function MissionSection({
  id,
  title,
  description,
  trailing,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id={`${id}-heading`} className="text-base font-semibold text-foreground">
            {title}
          </h2>
          {description ? <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p> : null}
        </div>
        {trailing}
      </div>
      {children}
    </section>
  );
}
