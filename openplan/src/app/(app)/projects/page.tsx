import { inBatches, readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { loadReportPacketFreshness, packetEvidenceUnavailable, UNASSESSED_PACKET_FRESHNESS } from "@/lib/reports/packet-freshness-loader";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Download, FolderKanban } from "lucide-react";
import { cn } from "@/lib/utils";
import { CartographicSelectionLink } from "@/components/cartographic/cartographic-selection-link";
import { navLabel } from "@/components/nav/nav-registry";
import { ProjectWorkspaceCreator } from "@/components/projects/project-workspace-creator";
import {
  ProjectPortfolioImporter,
  type PortfolioImportSummary,
} from "@/components/projects/project-portfolio-importer";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { ReportPacketCommandQueue } from "@/components/reports/report-packet-command-queue";
import {
  buildGrantDecisionModelingSupport,
  buildProjectGrantModelingEvidenceByProjectId,
  describeProjectGrantModelingReadiness,
} from "@/lib/grants/modeling-evidence";
import { buildAerialProjectPosture, type AerialProjectPosture } from "@/lib/aerial/public";
import { loadAerialPostureInputsForProjects } from "@/lib/aerial/queries";
import {
  describeComparisonSnapshotAggregate,
  describeEvidenceChainSummary,
  getReportNavigationHref,
  type ReportPacketFreshness,
  getReportPacketPriority,
  getReportPacketWorkStatus,
  parseStoredComparisonSnapshotAggregate,
  parseStoredEvidenceChainSummary,
} from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { FigureRow } from "@/components/ui/figure-row";
import { PageHeader } from "@/components/ui/page-header";
import { StateBlock } from "@/components/ui/state-block";
import { ProjectListSearch } from "@/components/projects/project-list-search";
import { ProjectPortfolioTable } from "@/components/projects/project-portfolio-table";
import { WorkPlanTemplateApplier } from "@/components/projects/work-plan-template-applier";
import {
  buildProjectPortfolioSummary,
  comparePortfolioNextDue,
  comparePortfolioUrgency,
  type ProjectPortfolioRow,
  limitPortfolioTable,
} from "@/lib/projects/portfolio";
import {
  compareProjectNames,
  pageOfProjects,
  parseProjectListQuery,
  projectListHref,
  projectMatchesSearch,
} from "@/lib/projects/project-list-filter";
import { loadProjectPortfolioInputs } from "@/lib/projects/portfolio-queries";
import { workPlanTemplateRegistry } from "@/lib/work-plans/built-in";
import { createClient } from "@/lib/supabase/server";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Projects");

type ProjectRow = {
  id: string;
  workspace_id: string;
  name: string;
  summary: string | null;
  status: string;
  plan_type: string;
  delivery_phase: string;
  created_at: string;
  updated_at: string;
};

type ProjectReportRow = {
  id: string;
  project_id: string;
  title: string;
  status: string;
  updated_at: string;
  generated_at: string | null;
  latest_artifact_kind: string | null;
};

type ProjectRtpLinkRow = {
  id: string;
  project_id: string;
  portfolio_role: string;
};

type PortfolioImportBatchRow = {
  id: string;
  source_sha256: string;
  source_format: "csv" | "xls" | "xlsx" | "ods";
  sheet_configurations_json: unknown;
  row_count: number;
  created_count: number;
  skipped_count: number;
  conflicted_count: number;
  invalid_count: number;
  previously_created_count: number;
  imported_at: string;
  source_document:
    | { title: string | null; original_filename: string | null }
    | Array<{ title: string | null; original_filename: string | null }>
    | null;
};

function titleize(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return value
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US");
}

function getProjectPacketCommandPriority(project: {
  reportSummary: {
    attentionCount: number;
    comparisonBackedCount: number;
  };
}) {
  if (project.reportSummary.attentionCount > 0) return 0;
  if (project.reportSummary.comparisonBackedCount > 0) return 1;
  return 2;
}

/** Whether the saved evidence shows a required sign-off still blocking this report. */
function isReportOnHold(report: { evidenceChainDigest: { blockedGateDetail: string | null } | null }) {
  return Boolean(report.evidenceChainDigest?.blockedGateDetail);
}

/** What a card says when the reports read failed, in place of a count of zero. */
const REPORTS_UNREADABLE_DETAIL =
  "The reports linked to this project could not be read, so this is unavailable rather than empty. It is not a finding that the project has no reports.";

function describeProjectPacketCommand(
  project: {
    reportSummary: {
      attentionCount: number;
      refreshRecommendedCount: number;
      noPacketCount: number;
      comparisonBackedCount: number;
      governanceHoldCount: number;
      recommendedReport: {
        title: string;
        packetFreshness: { label: string; detail: string };
      } | null;
    };
  },
  reportsReadFailed: boolean
) {
  const report = project.reportSummary.recommendedReport;

  // Checked before every packet rule below, because each of them reads an
  // absence as a finding — "generate the first packet" over a project whose
  // reports the database refused to hand over is a false instruction.
  if (reportsReadFailed && !report) {
    return {
      label: "First action: unavailable (the linked reports could not be read)",
      detail: REPORTS_UNREADABLE_DETAIL,
    };
  }

  if (report?.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED) {
    return {
      label: `First action: refresh ${report.title}`,
      detail: report.packetFreshness.detail,
    };
  }

  if (report?.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET) {
    return {
      label: `First action: generate ${report.title}`,
      detail: report.packetFreshness.detail,
    };
  }

  if (report && getReportPacketWorkStatus(report.packetFreshness.label).key === "review-evidence") {
    return {
      label: `First action: review ${report.title}`,
      detail: report.packetFreshness.detail,
    };
  }

  if (project.reportSummary.governanceHoldCount > 0 && report) {
    return {
      label: `First action: review governance hold in ${report.title}`,
      detail: "A report backed by evidence exists, but at least one report is still waiting for sign-off.",
    };
  }

  if (project.reportSummary.comparisonBackedCount > 0 && report) {
    return {
      label: `First action: review ${report.title}, which is backed by a comparison`,
      detail: `${project.reportSummary.comparisonBackedCount} report${project.reportSummary.comparisonBackedCount === 1 ? " carries" : "s carry"} saved comparison context that can support grant planning language or prioritization framing for this project. Treat it as planning support, not proof of award likelihood or a replacement for funding-source review.`,
    };
  }

  if (report) {
    return {
      label: `First action: review ${report.title}`,
      detail: report.packetFreshness.detail,
    };
  }

  return {
    label: "First action: create the first report",
    detail: "No reports linked yet. Open the project to write the first one.",
  };
}

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Projects"
        title="Workspace access required"
        description="Projects belong to a workspace. You are signed in, but this account is not in a workspace yet. A workspace is normally created for you when you sign up. Reload your workspace, or ask an owner/admin to add you to the correct one."
      />
    );
  }

  const workspaceId = membership.workspace_id;

  // Every read behind this registry is collected rather than discarded. The
  // portfolio read is the one that mattered most: `const { data }` gave `null`
  // for both "this workspace has no projects" and "the query failed", and the
  // page then told an agency "No project records yet. Create your first
  // project" over a portfolio it simply could not see. The other three feed the
  // per-card packet copy, which has its own false-absence sentence.
  const reads = new ReadFailureLog();

  // Status and search narrow the list and the table. Every header figure stays
  // a whole-workspace number.
  const listQuery = parseProjectListQuery(await searchParams);
  const statusFilter = listQuery.status;
  const matchesList = (project: { name: string; summary: string | null; status: string }) =>
    (!statusFilter || project.status === statusFilter) && projectMatchesSearch(project, listQuery.q);

  // The three reads that need nothing from each other start together. Projects
  // are read page by page: one unpaged read stops at the server's row cap with
  // no error, and the count in the header is then low with no warning.
  const [projectsResult, portfolioImportsResult, projectReportsResult] = await Promise.all([
    readEveryPageAsResult<ProjectRow>(
      (from, to) => supabase.from("projects")
        .select("id, workspace_id, name, summary, status, plan_type, delivery_phase, created_at, updated_at")
        .eq("workspace_id", workspaceId)
        .order("updated_at", { ascending: false }).order("id", { ascending: false }).range(from, to),
      "The project list read stopped before its last page.",
    ),
    supabase
      .from("project_portfolio_import_batches")
      .select(
        "id, source_sha256, source_format, sheet_configurations_json, row_count, created_count, skipped_count, conflicted_count, invalid_count, previously_created_count, imported_at, source_document:kb_documents!project_portfolio_import_batches_source_document_id_fkey(title, original_filename)"
      )
      .eq("workspace_id", workspaceId)
      .order("imported_at", { ascending: false })
      .limit(6),
    readEveryPageAsResult<ProjectReportRow>(
      (from, to) => supabase.from("reports")
        .select("id, project_id, title, status, updated_at, generated_at, latest_artifact_kind")
        .eq("workspace_id", workspaceId)
        .order("updated_at", { ascending: false }).order("id", { ascending: false }).range(from, to),
      "The project report read stopped before its last page.",
    ),
  ]);
  const projectsReadFailed = reads.check("your projects", projectsResult);
  const projectsData = projectsReadFailed ? [] : projectsResult.data;
  const importHistoryReadFailed = reads.check("recent project-list imports", portfolioImportsResult);
  const recentImports: PortfolioImportSummary[] = importHistoryReadFailed
    ? []
    : ((portfolioImportsResult.data ?? []) as PortfolioImportBatchRow[]).map((row) => {
        const source = Array.isArray(row.source_document)
          ? row.source_document[0] ?? null
          : row.source_document;
        return {
          id: row.id,
          sourceTitle: source?.title ?? null,
          sourceFilename: source?.original_filename ?? null,
          sourceHash: row.source_sha256,
          sourceFormat: row.source_format,
          sheetCount: Array.isArray(row.sheet_configurations_json)
            ? row.sheet_configurations_json.length
            : 0,
          rowCount: row.row_count,
          createdCount: row.created_count,
          skippedCount: row.skipped_count,
          conflictedCount: row.conflicted_count,
          invalidCount: row.invalid_count,
          previouslyCreatedCount: row.previously_created_count,
          importedAt: row.imported_at,
        };
      });

  const projectIds = (projectsData ?? []).map((project) => project.id);
  const matchedProjectIds = (projectsData ?? []).filter(matchesList).map((project) => project.id);
  const reportsReadFailed = reads.check("the reports linked to them", projectReportsResult);
  const projectReportsData = reportsReadFailed ? [] : projectReportsResult.data;
  const reportIds = (projectReportsData ?? []).map((report) => report.id);

  // The second wave needs only the ids above, so it also runs side by side. Ids
  // go out in batches: every project id in one filter makes a request a gateway
  // can refuse once a workspace has a few hundred projects.
  const [
    projectRtpLinkResults,
    packetLoad,
    { missions: aerialMissions, packages: aerialPackages },
    portfolioInputs,
  ] = await Promise.all([
      Promise.all(
        inBatches(projectIds).map((ids) =>
          supabase
            .from("project_rtp_cycle_links")
            .select("id, project_id, portfolio_role")
            .in("project_id", ids)
        )
      ),
      loadReportPacketFreshness(supabase, { workspaceId, reportIds }),
      loadAerialPostureInputsForProjects(supabase, projectIds),
      /**
       * THE PORTFOLIO TABLE'S OWN READS: six batched lanes, one per source, not
       * one set of reads per project. Every MATCHING project is covered, not
       * only the first screenful: the lanes are read once for the workspace
       * however many projects are grouped from them, so a project far down the
       * list still gets its next due date, and "Next due" can order the whole
       * list.
       */
      loadProjectPortfolioInputs(supabase, {
        workspaceId,
        projectIds: matchedProjectIds,
        maxProjects: Math.max(matchedProjectIds.length, 1),
      }),
    ]);
  const failedRtpLinkRead = projectRtpLinkResults.find((result) => result.error);
  const rtpLinksReadFailed = reads.check("RTP cycle links", failedRtpLinkRead ?? { error: null });
  const projectRtpLinksData = rtpLinksReadFailed
    ? []
    : projectRtpLinkResults.flatMap((result) => (result.data ?? []) as ProjectRtpLinkRow[]);
  for (const failure of packetLoad.failures) reads.check(failure.label, { error: failure });
  const packetsById = new Map(packetLoad.entries.map((entry) => [entry.reportId, entry]));
  const reportArtifactsData = packetLoad.entries.flatMap((entry) => entry.latestArtifact
    ? [{ ...entry.latestArtifact, report_id: entry.reportId }] : []);

  const aerialPostureByProjectId = new Map<string, AerialProjectPosture>();
  for (const projectId of projectIds) {
    const missions = aerialMissions.filter((m) => m.project_id === projectId);
    if (missions.length === 0) continue;
    const packages = aerialPackages.filter((p) => p.project_id === projectId);
    aerialPostureByProjectId.set(projectId, buildAerialProjectPosture(missions, packages));
  }

  const projectGrantModelingEvidenceByProjectId = buildProjectGrantModelingEvidenceByProjectId(
    (projectReportsData ?? []) as Array<{
      id: string;
      project_id: string;
      title: string;
      updated_at: string;
      generated_at: string | null;
      latest_artifact_kind: string | null;
    }>,
    (reportArtifactsData ?? []) as Array<{
      report_id: string;
      generated_at: string;
      metadata_json: Record<string, unknown> | null;
    }>,
    new Map(packetLoad.entries.map((entry) => [entry.reportId, entry.freshness]))
  );

  const reportsByProjectId = new Map<
    string,
    Array<
      ProjectReportRow & {
        packetFreshness: ReportPacketFreshness;
        evidenceChainDigest: ReturnType<typeof describeEvidenceChainSummary>;
        comparisonDigest: ReturnType<typeof describeComparisonSnapshotAggregate>;
      }
    >
  >();
  const rtpLinksByProjectId = new Map<string, ProjectRtpLinkRow[]>();
  for (const link of (projectRtpLinksData ?? []) as ProjectRtpLinkRow[]) {
    const current = rtpLinksByProjectId.get(link.project_id) ?? [];
    current.push(link);
    rtpLinksByProjectId.set(link.project_id, current);
  }

  for (const report of (projectReportsData ?? []) as ProjectReportRow[]) {
    const current = reportsByProjectId.get(report.project_id) ?? [];
    const latestArtifact = packetsById.get(report.id)?.latestArtifact ?? null;
    current.push({
      ...report,
      packetFreshness: packetsById.get(report.id)?.freshness ?? UNASSESSED_PACKET_FRESHNESS,
      comparisonDigest: describeComparisonSnapshotAggregate(
        parseStoredComparisonSnapshotAggregate(
          latestArtifact?.metadata_json ?? null
        )
      ),
      evidenceChainDigest: describeEvidenceChainSummary(
        parseStoredEvidenceChainSummary(
          latestArtifact?.metadata_json ?? null
        )
      ),
    });
    reportsByProjectId.set(report.project_id, current);
  }

  const projects = ((projectsData ?? []) as ProjectRow[]).map((project) => {
    const rtpLinks = rtpLinksByProjectId.get(project.id) ?? [];
    const reports = (reportsByProjectId.get(project.id) ?? []).sort((left, right) => {
      const freshnessPriority =
        getReportPacketPriority(left.packetFreshness.label) -
        getReportPacketPriority(right.packetFreshness.label);
      if (freshnessPriority !== 0) {
        return freshnessPriority;
      }
      // A held report goes first among equals, so the first action names it.
      const holdPriority = Number(isReportOnHold(right)) - Number(isReportOnHold(left));
      if (holdPriority !== 0) {
        return holdPriority;
      }

      return (
        new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime()
      );
    });
    const refreshRecommendedCount = reports.filter(
      (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
    ).length;
    const noPacketCount = reports.filter(
      (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
    ).length;
    const evidenceUnavailable = reportsReadFailed || reports.some((report) => packetEvidenceUnavailable(packetsById.get(report.id)));
    const evidenceBackedCount = reports.filter((report) =>
      report.evidenceChainDigest?.hasEvidence === true
    ).length;
    const governanceHoldCount = reports.filter(isReportOnHold).length;
    // Each report counts once, and a held report needs attention even when its
    // packet is current. The project page counts the same way.
    const attentionCount = reports.filter(
      (report) =>
        report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED ||
        report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET ||
        getReportPacketWorkStatus(report.packetFreshness.label).key === "review-evidence" ||
        isReportOnHold(report)
    ).length;
    const comparisonBackedCount = reports.filter((report) =>
      Boolean(report.comparisonDigest)
    ).length;
    const grantModelingEvidence =
      projectGrantModelingEvidenceByProjectId.get(project.id) ?? null;
    const grantModelingReadiness = describeProjectGrantModelingReadiness(
      grantModelingEvidence, evidenceUnavailable && !grantModelingEvidence
    );
    const grantModelingSupport = buildGrantDecisionModelingSupport(
      grantModelingEvidence,
      project.name, evidenceUnavailable && !grantModelingEvidence
    );

    const projectRecord = {
      ...project,
      reportSummary: {
        totalCount: reports.length,
        attentionCount,
        evidenceUnavailable,
        refreshRecommendedCount,
        noPacketCount,
        evidenceBackedCount,
        comparisonBackedCount,
        governanceHoldCount,
        recommendedReport: reports[0] ?? null,
      },
      grantModelingEvidence,
      grantModelingReadiness,
      grantModelingSupport,
      aerialPosture: aerialPostureByProjectId.get(project.id) ?? null,
      rtpSummary: {
        totalCount: rtpLinks.length,
        constrainedCount: rtpLinks.filter((link) => link.portfolio_role === "constrained").length,
        illustrativeCount: rtpLinks.filter((link) => link.portfolio_role === "illustrative").length,
        candidateCount: rtpLinks.filter((link) => link.portfolio_role === "candidate").length,
      },
    };

    const packetCommand = describeProjectPacketCommand(projectRecord, reportsReadFailed);
    if (
      projectRecord.reportSummary.attentionCount === 0 &&
      projectRecord.reportSummary.governanceHoldCount === 0 &&
      projectRecord.reportSummary.comparisonBackedCount > 0 &&
      projectRecord.grantModelingEvidence
    ) {
      packetCommand.detail = projectRecord.grantModelingSupport.recommendedNextActionSummary;
    }

    return {
      ...projectRecord,
      packetCommand,
    };
  }).sort((left, right) => {
    const commandPriority = getProjectPacketCommandPriority(left) - getProjectPacketCommandPriority(right);
    if (commandPriority !== 0) {
      return commandPriority;
    }

    return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
  });

  const matchedProjects = projects.filter(matchesList);

  const statusCounts = projects.reduce<Record<string, number>>((acc, project) => {
    acc[project.status] = (acc[project.status] ?? 0) + 1;
    return acc;
  }, {});

  const activeCount = projects.filter((project) => project.status === "active").length;
  const scopingCount = projects.filter((project) => project.delivery_phase === "scoping").length;
  const projectsWithReportAttentionCount = projects.filter(
    (project) => project.reportSummary.attentionCount > 0
  ).length;
  const projectsLinkedToRtpCount = projects.filter((project) => project.rtpSummary.totalCount > 0).length;
  const governanceHoldReportCount = projects.reduce(
    (sum, project) => sum + project.reportSummary.governanceHoldCount,
    0
  );

  /**
   * A COUNT IS A CLAIM, AND A FAILED READ CANNOT MAKE ONE.
   *
   * Every tile above is derived from `projects`, which is `[]` when the
   * portfolio read failed — so the header rendered "Projects 0 · Active 0 ·
   * Plan types 0" and a row of zeroed chips over an agency that may have
   * hundreds. Those are the largest numbers on the page and they read as
   * findings. "—" is the honest answer, and it is the same one the project
   * detail page already gives for an unreadable risk or issue count.
   *
   * Each count names the reads it actually depends on: the report chips are
   * unknown if EITHER the portfolio or the reports read failed, because a
   * complete project list with no reports attached produces the same zero.
   */
  const unknownIfUnread = (failed: boolean, value: number): number | string =>
    failed ? "—" : value;
  const portfolioCountsUnknown = projectsReadFailed;
  const reportCountsUnknown = projectsReadFailed || reportsReadFailed;
  const rtpCountsUnknown = projectsReadFailed || rtpLinksReadFailed;
  // Fold the loader's failures into the page's single banner. They are already
  // classified and labelled by the loader (which is the only module that knows
  // which tables it read); re-checking them here just puts them in one place.
  for (const failure of portfolioInputs.reads.all) {
    reads.check(failure.label, { error: { message: failure.message } });
  }
  const portfolioSummary = buildProjectPortfolioSummary({
    projects: matchedProjects.map((project) => ({
      id: project.id,
      name: project.name,
      status: project.status,
      deliveryPhase: project.delivery_phase,
      updatedAt: project.updated_at,
    })),
    inputs: portfolioInputs,
    now: new Date(),
  });
  const portfolioRowById = new Map(portfolioSummary.rows.map((row) => [row.id, row]));
  const byUpdated = (left: { updated_at: string }, right: { updated_at: string }) =>
    new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
  const byTableRow = (compare: (left: ProjectPortfolioRow, right: ProjectPortfolioRow) => number) =>
    (left: { id: string }, right: { id: string }) => {
      const leftRow = portfolioRowById.get(left.id);
      const rightRow = portfolioRowById.get(right.id);
      return leftRow && rightRow ? compare(leftRow, rightRow) : 0;
    };
  // One order for the list and the table. "Needs attention" keeps the list in
  // report-attention order, as before, and the table with the most late work
  // first. "Next due" is the date in the table's column, earliest first.
  const filteredProjects =
    listQuery.sort === "name"
      ? [...matchedProjects].sort(compareProjectNames)
      : listQuery.sort === "updated"
        ? [...matchedProjects].sort(byUpdated)
        : listQuery.sort === "due"
          ? [...matchedProjects].sort(byTableRow(comparePortfolioNextDue))
          : matchedProjects;
  const tableProjects =
    listQuery.sort === "attention"
      ? [...matchedProjects].sort(byTableRow(comparePortfolioUrgency))
      : filteredProjects;
  const portfolioTable = limitPortfolioTable({
    rows: tableProjects.flatMap((project) => portfolioRowById.get(project.id) ?? []),
    disclosures: portfolioSummary.disclosures,
  });
  const listPage = pageOfProjects(filteredProjects, listQuery.page);
  const listIsNarrowed = Boolean(statusFilter || listQuery.q);
  const workPlanTemplates = workPlanTemplateRegistry.list();

  const packetQueueProjects = projects.filter(
    (project) =>
      project.reportSummary.attentionCount > 0 ||
      project.reportSummary.governanceHoldCount > 0 ||
      project.reportSummary.comparisonBackedCount > 0
  );

  return (
    <section className="module-page grid-cols-[minmax(0,1fr)]">
      {reads.any ? (
        <StateBlock
          tone="danger"
          title="Partial project list unavailable"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      ) : null}

      <PageHeader
        title={navLabel("/projects")}
        description="Review project status, deadlines and outstanding decisions."
        actions={
          <>
            <a
              className="inline-flex min-h-11 items-center rounded-md border border-border bg-background/70 px-4 py-2 text-sm font-semibold text-foreground no-underline transition-colors hover:bg-muted"
              href="#import-project-list"
            >
              Import project list
            </a>
            <a
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-background/70 px-4 py-2 text-sm font-semibold text-foreground no-underline transition-colors hover:bg-muted"
              href="/api/projects/export/workbook"
              download
            >
              <Download className="h-4 w-4" />
              Download project workbook
            </a>
            <a
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-background/70 px-4 py-2 text-sm font-semibold text-foreground no-underline transition-colors hover:bg-muted"
              href="/api/projects/export/geojson"
              download
            >
              <Download className="h-4 w-4" />
              Download map layer
            </a>
            {/* The id stays on this wrapper, which the page owns, so the empty
                state's link to #create-project still lands on the button. */}
            <div id="create-project" className="scroll-mt-24">
              <ProjectWorkspaceCreator />
            </div>
          </>
        }
      >
        <FigureRow
          label="Project figures"
          figures={[
            {
              label: "Projects",
              value: unknownIfUnread(portfolioCountsUnknown, projects.length),
              note: portfolioCountsUnknown
                ? "Could not be read, so unknown, not zero."
                : `${scopingCount} in scoping`,
            },
            {
              label: "Active",
              value: unknownIfUnread(portfolioCountsUnknown, activeCount),
              note: portfolioCountsUnknown ? "Could not be read, so unknown, not zero." : null,
            },
            {
              label: "Report attention",
              value: unknownIfUnread(reportCountsUnknown, projectsWithReportAttentionCount),
              note: reportCountsUnknown
                ? "Reports could not be read, so unknown, not zero."
                : projects.some((project) => project.reportSummary.evidenceUnavailable)
                  ? "Reports on hold are unknown until report evidence can be read."
                  : `${governanceHoldReportCount} ${governanceHoldReportCount === 1 ? "report" : "reports"} on hold`,
            },
            {
              label: "RTP-linked",
              value: unknownIfUnread(rtpCountsUnknown, projectsLinkedToRtpCount),
              note: rtpCountsUnknown ? "RTP links could not be read, so unknown, not zero." : null,
            },
          ]}
        />
      </PageHeader>

      {/* ABOVE the cards, deliberately: the comparative view comes first, and
          the cards below keep everything they always said. Both are skipped
          when the portfolio read failed — a table of "—" over a list that
          already says why would be noise. The table is also skipped when a
          search or filter matches nothing: its empty text is about a
          workspace with no projects, and the list below says what happened. */}
      {projectsReadFailed || (projects.length > 0 && matchedProjects.length === 0) ? null : (
        <ProjectPortfolioTable summary={portfolioTable} />
      )}

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Project list</h2>
          </div>
          <span className="module-record-chip">
            <FolderKanban className="h-3.5 w-3.5" />
            <span>Total</span>
            <strong>{projects.length}</strong>
          </span>
        </div>

        {/* Status filter bar */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-3 text-compact">
          <Link
            href={projectListHref({ q: listQuery.q, sort: listQuery.sort })}
            className={cn(
              "rounded px-2 py-0.5 transition-colors",
              !statusFilter ? "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300" : "text-muted-foreground hover:text-foreground"
            )}
          >
            All ({projects.length})
          </Link>
          {Object.entries(statusCounts)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([status, count]) => (
              <Link
                key={status}
                href={projectListHref({ status, q: listQuery.q, sort: listQuery.sort })}
                className={cn(
                  "rounded px-2 py-0.5 transition-colors",
                  statusFilter === status ? "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {titleize(status)} ({count})
              </Link>
            ))}
        </div>
        {projectsReadFailed || projects.length === 0 ? null : <ProjectListSearch query={listQuery} />}

        {projectsReadFailed ? (
          /* Never "No project records yet" on a failed read: that sentence
             tells an agency it has no portfolio, and invites a planner to
             create a duplicate of a project that already exists. */
          <div className="module-empty-state mt-5 text-sm">
            OpenPlan could not load the project list. Existing projects may still be on file.
            Reload the page. If the problem persists, send the error above to your administrator.
          </div>
        ) : projects.length === 0 ? (
          <div className="module-empty-state mt-5 text-sm">
            Projects gives each piece of work your agency delivers (a corridor study, an intersection
            fix, a trail segment) one place that plans, funding, models, and reports all connect to.
            Create your first project to start tracking its milestones and money in one place.
            <div className="mt-3">
              <a href="#create-project" className="inline-flex items-center rounded border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted/40">
                Create a project
              </a>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-5">
              <ReportPacketCommandQueue
                title="Pending report reviews"
                description="Review these reports before generating or sharing updated packets."
                items={packetQueueProjects.slice(0, 5).map((project) => {
                  const report = project.reportSummary.recommendedReport;
                  const badges: Array<{ label: string; value?: string | number | null }> = [];
                  if (project.reportSummary.attentionCount > 0) {
                    badges.push({ label: "Attention", value: project.reportSummary.attentionCount });
                  }
                  if (project.reportSummary.comparisonBackedCount > 0) {
                    badges.push({ label: "Comparison-backed", value: project.reportSummary.comparisonBackedCount });
                  }
                  if (project.reportSummary.governanceHoldCount > 0) {
                    badges.push({ label: "On hold", value: project.reportSummary.governanceHoldCount });
                  }
                  return {
                    key: `queue-${project.id}`,
                    href: report
                      ? getReportNavigationHref(report.id, report.packetFreshness.label)
                      : `/projects/${project.id}`,
                    title: project.name,
                    subtitle: project.packetCommand.label,
                    detail: project.packetCommand.detail,
                    badges,
                  };
                })}
                emptyLabel={
                  reportsReadFailed
                    ? "This is unavailable: the linked reports could not be read, so it is not a finding that nothing needs doing."
                    : "No report work is waiting anywhere in your portfolio."
                }
              />
            </div>

            {listPage.total > 0 && (listIsNarrowed || listPage.pageCount > 1) ? (
              <p className="mt-3 text-sm text-muted-foreground" role="status">
                {listPage.pageCount > 1
                  ? `${listPage.from} to ${listPage.to} of ${listPage.total}`
                  : `${listPage.total} of ${projects.length} projects`}
              </p>
            ) : null}

            <div className="mt-4 module-record-list">
              {listPage.total === 0 ? (
                <div className="module-empty-state text-sm" role="status">
                  {!listQuery.q
                    ? "No projects match the current filter."
                    : statusFilter
                      ? `No ${titleize(statusFilter).toLowerCase()} project matches "${listQuery.q}".`
                      : `No project matches "${listQuery.q}".`}{" "}
                  {/* Same place as the "Clear search" link beside the search
                      box: the search goes, the status filter stays. */}
                  <Link
                    href={projectListHref({ status: listQuery.q ? statusFilter : null, sort: listQuery.sort })}
                    className="text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-300"
                  >
                    {listQuery.q ? "Clear search" : "Clear filter"}
                  </Link>
                </div>
              ) : listPage.rows.map((project) => (
                <CartographicSelectionLink
                  key={project.id}
                  href={`/projects/${project.id}`}
                  className="module-record-row is-interactive group block"
                  selection={{
                    kind: "project",
                    title: project.name,
                    kicker: `${titleize(project.plan_type)} · ${titleize(project.delivery_phase)}`,
                    avatarChar: project.name[0],
                    meta: [
                      { label: "status", value: titleize(project.status) },
                      { label: "reports", value: String(project.reportSummary.totalCount) },
                      ...(project.reportSummary.attentionCount > 0
                        ? [{ label: "need attention", value: String(project.reportSummary.attentionCount), tone: "warn" as const }]
                        : []),
                      ...(project.rtpSummary.totalCount > 0
                        ? [{ label: "RTP cycles", value: String(project.rtpSummary.totalCount) }]
                        : []),
                      ...(project.aerialPosture && project.aerialPosture.missionCount > 0
                        ? [{ label: "missions", value: String(project.aerialPosture.missionCount) }]
                        : []),
                    ],
                  }}
                >
                  <div className="module-record-head">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        <span className="module-record-chip"><span>Status</span><strong>{titleize(project.status)}</strong></span>
                        <span className="module-record-chip"><span>Plan</span><strong>{titleize(project.plan_type)}</strong></span>
                        <span className="module-record-chip"><span>Phase</span><strong>{titleize(project.delivery_phase)}</strong></span>
                      </div>

                      <div className="space-y-1">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <h3 className="module-record-title transition group-hover:text-primary">
                            {project.name}
                          </h3>
                          <p className="module-record-stamp shrink-0">Updated {fmtDate(project.updated_at)}</p>
                        </div>
                        <p className="module-record-summary line-clamp-2">
                          {project.summary || "No summary yet."}
                        </p>
                      </div>
                    </div>

                    <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:text-primary" />
                  </div>

                  <div className="module-record-meta">
                    <span className="module-record-chip"><span>Created</span><strong>{fmtDate(project.created_at)}</strong></span>
                    {project.rtpSummary.totalCount > 0 ? (
                      <span className="module-record-chip"><span>RTP cycles</span><strong>{project.rtpSummary.totalCount}</strong></span>
                    ) : null}
                    {project.rtpSummary.constrainedCount > 0 ? (
                      <span className="module-record-chip"><span>Constrained</span><strong>{project.rtpSummary.constrainedCount}</strong></span>
                    ) : null}
                    {/* "—", not 0: the count is unknown when the read failed. */}
                    <span className="module-record-chip"><span>Reports</span><strong>{reportsReadFailed ? "—" : project.reportSummary.totalCount}</strong></span>
                    {project.reportSummary.attentionCount > 0 ? (
                      <span className="module-record-chip"><span>Need attention</span><strong>{project.reportSummary.attentionCount}</strong></span>
                    ) : null}
                    {project.reportSummary.evidenceBackedCount > 0 ? (
                      <span className="module-record-chip"><span>Evidence-backed</span><strong>{project.reportSummary.evidenceBackedCount}</strong></span>
                    ) : null}
                    {project.reportSummary.comparisonBackedCount > 0 ? (
                      <span className="module-record-chip"><span>Comparison-backed</span><strong>{project.reportSummary.comparisonBackedCount}</strong></span>
                    ) : null}
                    {project.grantModelingReadiness ? (
                      <span className="module-record-chip"><span>Grant review</span><strong>{project.grantModelingReadiness.label}</strong></span>
                    ) : null}
                    {project.reportSummary.governanceHoldCount > 0 ? (
                      <span className="module-record-chip"><span>On hold</span><strong>{project.reportSummary.governanceHoldCount}</strong></span>
                    ) : null}
                    {project.aerialPosture && project.aerialPosture.missionCount > 0 ? (
                      <span className="module-record-chip">
                        <span>Aerial</span>
                        <strong>{project.aerialPosture.missionCount} mission{project.aerialPosture.missionCount === 1 ? "" : "s"}</strong>
                      </span>
                    ) : null}
                    {project.aerialPosture?.verificationReadiness === "ready" ? (
                      <span className="module-record-chip"><span>Verification</span><strong>Ready</strong></span>
                    ) : project.aerialPosture?.verificationReadiness === "partial" ? (
                      <span className="module-record-chip"><span>Verification</span><strong>Partial</strong></span>
                    ) : null}
                  </div>

                  {/* One line. The reasons, the evidence and the grant review are
                      on the project page. The second line appears only when a
                      read failed, because that is a warning, not detail. */}
                  <div className="mt-3 border-t border-border/70 pt-3">
                    <p className="text-label font-semibold text-muted-foreground">
                      Next action
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {project.packetCommand.label}
                    </p>
                    {project.reportSummary.evidenceUnavailable ? (
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {project.reportSummary.recommendedReport
                          ? project.packetCommand.detail
                          : REPORTS_UNREADABLE_DETAIL}
                      </p>
                    ) : null}
                  </div>
                </CartographicSelectionLink>
              ))}
            </div>

            {listPage.pageCount > 1 ? (
              <nav aria-label="Project list pages" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                {listPage.page > 1 ? (
                  <Link
                    href={projectListHref({ ...listQuery, page: listPage.page - 1 })}
                    className="inline-flex min-h-11 items-center rounded-md border border-border px-4 font-semibold text-foreground no-underline hover:bg-muted"
                  >
                    Previous
                  </Link>
                ) : null}
                <span className="text-muted-foreground">
                  Page {listPage.page} of {listPage.pageCount}
                </span>
                {listPage.page < listPage.pageCount ? (
                  <Link
                    href={projectListHref({ ...listQuery, page: listPage.page + 1 })}
                    className="inline-flex min-h-11 items-center rounded-md border border-border px-4 font-semibold text-foreground no-underline hover:bg-muted"
                  >
                    Next
                  </Link>
                ) : null}
              </nav>
            ) : null}
          </>
        )}
      </article>

      {/* Tools that act on many projects at once, after the list
          (October 10, 2026). The importer's own section keeps the
          #import-project-list anchor the header button points at. */}
      <section aria-labelledby="project-tools" className="grid gap-4">
        <h2 id="project-tools" className="module-section-title">
          Project setup tools
        </h2>
        {projectsReadFailed ? null : (
          <details className="rtp-cycle-more">
            <summary>Work plan templates</summary>
            <div className="mt-3">
              <WorkPlanTemplateApplier
                projects={filteredProjects.map((project) => ({ id: project.id, name: project.name }))}
                templates={workPlanTemplates}
              />
            </div>
          </details>
        )}
        <ProjectPortfolioImporter
          workspaceId={workspaceId}
          recentImports={recentImports}
          historyReadFailed={importHistoryReadFailed}
        />
      </section>
    </section>
  );
}
