import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CalendarClock, FolderKanban } from "lucide-react";
import { CartographicSelectionLink } from "@/components/cartographic/cartographic-selection-link";
import { navLabel } from "@/components/nav/nav-registry";
import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { ProgramCreator } from "@/components/programs/program-creator";
import { ReportPacketCommandQueue } from "@/components/reports/report-packet-command-queue";
import { FigureRow } from "@/components/ui/figure-row";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { likelyFundingOpportunities } from "@/lib/projects/funding";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { createClient } from "@/lib/supabase/server";
import { formatDeadline } from "@/lib/grants/deadline-edit";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import {
  formatFundingOpportunityDecisionLabel,
  buildProgramReadiness,
  buildProgramWorkflowSummary,
  formatFundingOpportunityStatusLabel,
  formatFiscalWindow,
  formatProgramFundingClassificationLabel,
  formatProgramStatusLabel,
  formatProgramTypeLabel,
  fundingOpportunityDecisionTone,
  fundingOpportunityStatusTone,
  programStatusTone,
  summarizePursuedDollars,
} from "@/lib/programs/catalog";
import {
  getReportNavigationHref,
  getReportPacketFreshness,
  getReportPacketPriority,
} from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { moduleMetadata } from "@/lib/ui/page-title";
import { formatMoney, ROUNDED_MONEY_NOTE } from "@/lib/money/format";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";

export const metadata = moduleMetadata("Programming cycles");

type ProgramsPageSearchParams = Promise<{
  projectId?: string;
  programType?: string;
  status?: string;
}>;

type ProgramRow = {
  id: string;
  workspace_id: string;
  project_id: string | null;
  title: string;
  program_type: string;
  status: string;
  cycle_name: string;
  funding_classification: string | null;
  sponsor_agency: string | null;
  owner_label: string | null;
  cadence_label: string | null;
  fiscal_year_start: number | null;
  fiscal_year_end: number | null;
  nomination_due_at: string | null;
  adoption_target_at: string | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
  projects:
    | {
        id: string;
        name: string;
      }
    | Array<{
        id: string;
        name: string;
      }>
    | null;
};

type ProgramLinkRow = {
  program_id: string;
  link_type: string;
  linked_id: string;
};

type ProgramReportRow = {
  id: string;
  project_id: string | null;
  title: string | null;
  report_type: string | null;
  status: string | null;
  generated_at: string | null;
  latest_artifact_kind: string | null;
  updated_at: string | null;
};

type ProgramReportArtifactRow = {
  report_id: string;
  generated_at: string | null;
};

type FundingOpportunityRow = {
  id: string;
  workspace_id: string;
  program_id: string | null;
  project_id: string | null;
  title: string;
  opportunity_status: string;
  decision_state: string;
  has_source_backed_issuance: boolean;
  agency_name: string | null;
  owner_label: string | null;
  cadence_label: string | null;
  expected_award_amount: number | string | null;
  opens_at: string | null;
  closes_at: string | null;
  decision_due_at: string | null;
  summary: string | null;
  updated_at: string;
  created_at: string;
  programs:
    | {
        id: string;
        title: string;
        funding_classification: string | null;
      }
    | Array<{
        id: string;
        title: string;
        funding_classification: string | null;
      }>
    | null;
  projects:
    | {
        id: string;
        name: string;
      }
    | Array<{
        id: string;
        name: string;
      }>
    | null;
};

export default async function ProgramsPage({
  searchParams,
}: {
  searchParams: ProgramsPageSearchParams;
}) {
  const filters = await searchParams;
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
        moduleLabel="Programs"
        title="Program workspace required"
        description="Programming cycles belong to a workspace. You are signed in, but this account is not in a workspace yet. Showing an empty list here would look like you have no cycles, which is not what this means."
      />
    );
  }

  // A failed query must not appear as an empty list of programming cycles
  // or funding opportunities. Record the outcome of each read.
  // The creation forms are hidden from a role the server would refuse.
  const canWrite = canAccessWorkspaceAction("programs.write", membership.role);
  const reads = new ReadFailureLog();

  const [programsResult, projectsResult, fundingOpportunitiesResult, calendar] = await Promise.all([
    // Scoped to the active workspace — RLS grants ALL memberships, so without
    // the filter a multi-workspace member saw every workspace's programs,
    // opportunities, and projects mixed (2026-08-03 review).
    supabase
      .from("programs")
      .select(
        "id, workspace_id, project_id, title, program_type, status, cycle_name, funding_classification, sponsor_agency, owner_label, cadence_label, fiscal_year_start, fiscal_year_end, nomination_due_at, adoption_target_at, summary, created_at, updated_at, projects(id, name)"
      )
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("projects")
      .select("id, workspace_id, name, status, delivery_phase, updated_at")
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
    readEveryPageAsResult<FundingOpportunityRow>(
      (from, to) =>
        supabase
          .from("funding_opportunities")
          .select(
            "id, workspace_id, program_id, project_id, title, opportunity_status, decision_state, has_source_backed_issuance, agency_name, owner_label, cadence_label, expected_award_amount, opens_at, closes_at, decision_due_at, summary, created_at, updated_at, programs(id, title, funding_classification), projects(id, name)"
          )
          .eq("workspace_id", membership.workspace_id)
          .order("updated_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      "The funding call read stopped before its last page."
    ),
    // An opportunity's dates are shown on the workspace's clock, as on Grants.
    loadWorkspaceCalendar(supabase, membership.workspace_id),
  ]);

  const workspaceCalendar = verifiedCalendar(calendar);

  const programsUnreadable = reads.check("the programming-cycle catalog", programsResult);
  reads.check("selectable projects", projectsResult);
  const fundingOpportunitiesUnreadable = reads.check("the funding-opportunity catalog", fundingOpportunitiesResult);

  const programsData = programsResult.data;
  const projectsData = projectsResult.data;
  const fundingOpportunitiesData = fundingOpportunitiesResult.data;

  const programs = (programsData ?? []) as ProgramRow[];
  const fundingOpportunities = (fundingOpportunitiesData ?? [])
    .map((opportunity) => ({
      ...opportunity,
      program: Array.isArray(opportunity.programs) ? (opportunity.programs[0] ?? null) : opportunity.programs ?? null,
      project: Array.isArray(opportunity.projects) ? (opportunity.projects[0] ?? null) : opportunity.projects ?? null,
    }))
    .sort((left, right) => {
      const priority = (value: string) => {
        if (value === "open") return 0;
        if (value === "upcoming") return 1;
        if (value === "closed") return 2;
        if (value === "awarded") return 3;
        return 4;
      };

      const priorityDelta = priority(left.opportunity_status) - priority(right.opportunity_status);
      if (priorityDelta !== 0) {
        return priorityDelta;
      }

      const leftTime = new Date(left.closes_at ?? left.opens_at ?? left.updated_at).getTime();
      const rightTime = new Date(right.closes_at ?? right.opens_at ?? right.updated_at).getTime();
      return leftTime - rightTime;
    });
  const programIds = programs.map((program) => program.id);
  const projectIds = [...new Set(programs.map((program) => program.project_id).filter((value): value is string => Boolean(value)))];

  const [linksResult, plansResult, projectReportsResult, campaignsResult, workProgramsResult, workProgramAdoptionResult] = await Promise.all([
    programIds.length
      ? // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
        readEveryPageAsResult<{ program_id: string; link_type: string; linked_id: string }>(
          (from, to) =>
            supabase
              .from("program_links")
              .select("program_id, link_type, linked_id")
              .in("program_id", programIds)
              .order("id", { ascending: true })
              .range(from, to),
          "The program link read stopped before its last page."
        )
      : Promise.resolve({ data: [], error: null }),
    projectIds.length ? supabase.from("plans").select("id, project_id").in("project_id", projectIds) : Promise.resolve({ data: [], error: null }),
    projectIds.length
      ? supabase
          .from("reports")
          .select(
            "id, project_id, title, report_type, status, generated_at, latest_artifact_kind, updated_at"
          )
          .in("project_id", projectIds)
      : Promise.resolve({ data: [], error: null }),
    projectIds.length
      ? supabase.from("engagement_campaigns").select("id, project_id").in("project_id", projectIds)
      : Promise.resolve({ data: [], error: null }),
    // A program has a work program once its first preparation revision is
    // saved. Revisions are numbered from 1 per program and never deleted, so
    // revision 1 is one row per work program however long its history is.
    programIds.length
      ? supabase
          .from("program_work_program_revisions")
          .select("program_id")
          .in("program_id", programIds)
          .eq("revision", 1)
      : Promise.resolve({ data: [], error: null }),
    // One row per program, written at its first review step. Adoption sets
    // `effective_revision_id`; withdrawing the adoption clears it.
    programIds.length
      ? supabase
          .from("program_work_program_workflow")
          .select("program_id, effective_revision_id")
          .in("program_id", programIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // Each `check` runs unconditionally — `||` would short-circuit and leave the
  // later failures out of the disclosure.
  const programLinksUnreadable = reads.check("program link sets", linksResult);
  const planCountsUnreadable = reads.check("plans on the linked projects", plansResult);
  const projectReportsUnreadable = reads.check("reports on the linked projects", projectReportsResult);
  const campaignCountsUnreadable = reads.check("engagement campaigns on the linked projects", campaignsResult);
  // Checked separately so a failed adoption read cannot hide the list itself.
  const workProgramsUnreadable = reads.check("work programs", workProgramsResult);
  const workProgramAdoptionUnreadable = reads.check("work program adoption", workProgramAdoptionResult);

  const workProgramIds = new Set(
    ((workProgramsResult.data ?? []) as Array<{ program_id: string }>).map((row) => row.program_id)
  );
  const adoptedWorkProgramIds = new Set(
    ((workProgramAdoptionResult.data ?? []) as Array<{ program_id: string; effective_revision_id: string | null }>)
      .filter((row) => Boolean(row.effective_revision_id))
      .map((row) => row.program_id)
  );
  // Every work program and every measure fund, unfiltered: this is the way in,
  // not a view of the list below. An Overall Work Program is listed before its
  // first version is saved, so a new one can be found here too.
  const programDoors = [
    ...programs
      .filter((program) => program.program_type === "owp_upwp" || workProgramIds.has(program.id))
      .map((program) => ({
        key: `work-program-${program.id}`,
        href: `/programs/${program.id}/work-program`,
        title: program.title,
        kind: "Work program",
        state: workProgramAdoptionUnreadable
          ? null
          : adoptedWorkProgramIds.has(program.id)
            ? "Adopted"
            : "Not adopted yet",
      })),
    ...programs
      .filter((program) => program.program_type === "local_measure")
      .map((program) => ({
        key: `measure-${program.id}`,
        href: `/programs/${program.id}/measure`,
        title: program.title,
        kind: "Measure fund",
        state: null,
      })),
  ];

  const linksByProgram = new Map<string, ProgramLinkRow[]>();
  for (const link of (linksResult.data ?? []) as ProgramLinkRow[]) {
    const current = linksByProgram.get(link.program_id) ?? [];
    current.push(link);
    linksByProgram.set(link.program_id, current);
  }

  const explicitReportIds = Array.from(
    new Set(
      ((linksResult.data ?? []) as ProgramLinkRow[])
        .filter((link) => link.link_type === "report")
        .map((link) => link.linked_id)
    )
  );

  const explicitReportsResult = explicitReportIds.length
    ? await supabase
        .from("reports")
        .select(
          "id, project_id, title, report_type, status, generated_at, latest_artifact_kind, updated_at"
        )
        .in("id", explicitReportIds)
    : { data: [], error: null };

  const reportIds = Array.from(
    new Set(
      [
        ...((projectReportsResult.data ?? []) as ProgramReportRow[]).map((row) => row.id),
        ...((explicitReportsResult.data ?? []) as ProgramReportRow[]).map((row) => row.id),
      ].filter(Boolean)
    )
  );
  const reportArtifactsResult = reportIds.length
    ? await supabase
        .from("report_artifacts")
        .select("report_id, generated_at")
        .in("report_id", reportIds)
        .order("generated_at", { ascending: false })
    : { data: [], error: null };

  const explicitReportsUnreadable = reads.check("reports linked to these programs", explicitReportsResult);
  const reportArtifactsUnreadable = reads.check("stored report artifacts", reportArtifactsResult);

  // Readiness, packet posture and the per-row workflow verdict are all computed
  // from these counts. A zero from a failed read becomes a confident "missing
  // basis" line on every card in the registry.
  const rowBasisUnreadable =
    programLinksUnreadable ||
    planCountsUnreadable ||
    projectReportsUnreadable ||
    campaignCountsUnreadable ||
    explicitReportsUnreadable ||
    reportArtifactsUnreadable;

  const latestArtifactGeneratedAtByReportId = new Map<string, string | null>();
  for (const artifact of (reportArtifactsResult.data ?? []) as ProgramReportArtifactRow[]) {
    if (!latestArtifactGeneratedAtByReportId.has(artifact.report_id)) {
      latestArtifactGeneratedAtByReportId.set(artifact.report_id, artifact.generated_at);
    }
  }

  const planCountsByProject = new Map<string, number>();
  for (const row of plansResult.data ?? []) {
    if (!row.project_id) continue;
    planCountsByProject.set(row.project_id, (planCountsByProject.get(row.project_id) ?? 0) + 1);
  }

  const reportsByProject = new Map<
    string,
    Array<
      ProgramReportRow & {
        packetFreshness: ReturnType<typeof getReportPacketFreshness>;
      }
    >
  >();
  const explicitReportById = new Map<
    string,
    ProgramReportRow & {
      packetFreshness: ReturnType<typeof getReportPacketFreshness>;
    }
  >();
  const reportCountsByProject = new Map<string, number>();
  const generatedReportCountsByProject = new Map<string, number>();
  for (const row of (projectReportsResult.data ?? []) as ProgramReportRow[]) {
    if (!row.project_id) continue;
    const hydratedRow = {
      ...row,
      packetFreshness: getReportPacketFreshness({
        latestArtifactKind: row.latest_artifact_kind,
        generatedAt:
          latestArtifactGeneratedAtByReportId.get(row.id) ?? row.generated_at,
        updatedAt: row.updated_at,
      }),
    };
    const current = reportsByProject.get(row.project_id) ?? [];
    current.push(hydratedRow);
    reportsByProject.set(row.project_id, current);
    reportCountsByProject.set(row.project_id, (reportCountsByProject.get(row.project_id) ?? 0) + 1);
    if (row.status === "generated") {
      generatedReportCountsByProject.set(row.project_id, (generatedReportCountsByProject.get(row.project_id) ?? 0) + 1);
    }
  }

  for (const row of (explicitReportsResult.data ?? []) as ProgramReportRow[]) {
    explicitReportById.set(row.id, {
      ...row,
      packetFreshness: getReportPacketFreshness({
        latestArtifactKind: row.latest_artifact_kind,
        generatedAt:
          latestArtifactGeneratedAtByReportId.get(row.id) ?? row.generated_at,
        updatedAt: row.updated_at,
      }),
    });
  }

  const campaignCountsByProject = new Map<string, number>();
  for (const row of campaignsResult.data ?? []) {
    if (!row.project_id) continue;
    campaignCountsByProject.set(row.project_id, (campaignCountsByProject.get(row.project_id) ?? 0) + 1);
  }

  const allTypedPrograms = programs
    .map((program) => {
      const project = Array.isArray(program.projects) ? program.projects[0] ?? null : program.projects ?? null;
      const links = linksByProgram.get(program.id) ?? [];
      const explicitPlanCount = links.filter((link) => link.link_type === "plan").length;
      const explicitReportCount = links.filter((link) => link.link_type === "report").length;
      const explicitCampaignCount = links.filter((link) => link.link_type === "engagement_campaign").length;
      const explicitProjectCount = links.filter((link) => link.link_type === "project_record" && link.linked_id !== program.project_id).length;
      const planCount = explicitPlanCount + (program.project_id ? planCountsByProject.get(program.project_id) ?? 0 : 0);
      const reportCount = explicitReportCount + (program.project_id ? reportCountsByProject.get(program.project_id) ?? 0 : 0);
      const engagementCampaignCount =
        explicitCampaignCount + (program.project_id ? campaignCountsByProject.get(program.project_id) ?? 0 : 0);
      const generatedReportCount =
        explicitReportCount + (program.project_id ? generatedReportCountsByProject.get(program.project_id) ?? 0 : 0);
      const linkedReports = new Map<
        string,
        ProgramReportRow & {
          packetFreshness: ReturnType<typeof getReportPacketFreshness>;
        }
      >();
      for (const report of program.project_id ? reportsByProject.get(program.project_id) ?? [] : []) {
        linkedReports.set(report.id, report);
      }
      for (const link of links.filter((item) => item.link_type === "report")) {
        const explicitReport = explicitReportById.get(link.linked_id);
        if (explicitReport) {
          linkedReports.set(explicitReport.id, explicitReport);
        }
      }
      const sortedLinkedReports = [...linkedReports.values()].sort((left, right) => {
        const freshnessPriority =
          getReportPacketPriority(left.packetFreshness.label) -
          getReportPacketPriority(right.packetFreshness.label);
        if (freshnessPriority !== 0) {
          return freshnessPriority;
        }

        return new Date(right.updated_at ?? 0).getTime() - new Date(left.updated_at ?? 0).getTime();
      });
      const packetAttentionCount = sortedLinkedReports.filter(
        (report) =>
          report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED ||
          report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
      ).length;
      const recommendedReport = sortedLinkedReports[0] ?? null;
      const readiness = buildProgramReadiness({
        cycleName: program.cycle_name,
        hasProject: Boolean(program.project_id || explicitProjectCount > 0),
        planCount,
        reportCount,
        engagementCampaignCount,
        sponsorAgency: program.sponsor_agency,
        fiscalYearStart: program.fiscal_year_start,
        fiscalYearEnd: program.fiscal_year_end,
        nominationDueAt: program.nomination_due_at,
        adoptionTargetAt: program.adoption_target_at,
      });

      return {
        ...program,
        project,
        readiness,
        linkageCounts: {
          plans: planCount,
          reports: reportCount,
          engagementCampaigns: engagementCampaignCount,
          relatedProjects: explicitProjectCount + (program.project_id ? 1 : 0),
        },
        packetSummary: {
          linkedReportCount: sortedLinkedReports.length,
          attentionCount: packetAttentionCount,
          noPacketCount: sortedLinkedReports.filter(
            (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
          ).length,
          refreshRecommendedCount: sortedLinkedReports.filter(
            (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
          ).length,
          recommendedReport,
        },
        workflow: buildProgramWorkflowSummary({
          programStatus: program.status,
          readiness,
          planCount,
          reportCount,
          generatedReportCount,
          engagementCampaignCount,
          approvedEngagementItemCount: 0,
          pendingEngagementItemCount: 0,
        }),
      };
    });

  const typedPrograms = allTypedPrograms
    .filter((program) => (filters.projectId ? program.project_id === filters.projectId : true))
    .filter((program) => (filters.programType ? program.program_type === filters.programType : true))
    .filter((program) => (filters.status ? program.status === filters.status : true));

  const activeFilterLabels = [
    filters.projectId
      ? `project ${
          (projectsData ?? []).find((project) => project.id === filters.projectId)?.name ??
          filters.projectId
        }`
      : null,
    filters.programType ? `program type ${formatProgramTypeLabel(filters.programType)}` : null,
    filters.status ? `status ${formatProgramStatusLabel(filters.status)}` : null,
  ].filter((label): label is string => Boolean(label));
  const hasProgramCatalogFilters = activeFilterLabels.length > 0;
  const emptyProgramCatalogTitle = hasProgramCatalogFilters
    ? "No matching programming cycles"
    : "No programming cycles yet";
  const emptyProgramCatalogDescription = hasProgramCatalogFilters
    ? `The workspace has ${allTypedPrograms.length} programming ${
        allTypedPrograms.length === 1 ? "cycle" : "cycles"
      }, but none match ${activeFilterLabels.join(" + ")}. Clear or change the filters to review the full catalog.`
    : canWrite
      ? "Create an agency work program or an RTIP / STIP package. Keep its cycle, responsible agency and linked work together."
      : undefined;

  const packetQueuePrograms = typedPrograms
    .filter(
      (program) =>
        program.packetSummary.attentionCount > 0 ||
        program.packetSummary.linkedReportCount === 0
    )
    .sort((left, right) => {
      const leftPriority = left.packetSummary.attentionCount > 0 ? 0 : 1;
      const rightPriority = right.packetSummary.attentionCount > 0 ? 0 : 1;
      if (leftPriority !== rightPriority) {
        return leftPriority - rightPriority;
      }

      return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
    });
  const packetSummaryByProgramId = new Map(
    typedPrograms.map((program) => [program.id, program.packetSummary] as const)
  );

  const activeCount = typedPrograms.filter((program) => ["assembling", "submitted", "programmed"].includes(program.status)).length;
  const readyCount = typedPrograms.filter((program) => program.readiness.ready).length;
  const rtipStipCount = typedPrograms.filter((program) => ["rtip", "stip"].includes(program.program_type)).length;
  const packetAttentionProgramCount = typedPrograms.filter(
    (program) => program.packetSummary.attentionCount > 0
  ).length;

  const opportunityPacketRiskCount = fundingOpportunities.filter((opportunity) => {
    if (!opportunity.program_id) return true;
    const packetSummary = packetSummaryByProgramId.get(opportunity.program_id);
    return Boolean(
      packetSummary &&
        (packetSummary.attentionCount > 0 || packetSummary.linkedReportCount === 0)
    );
  }).length;
  const queuedOpportunities = fundingOpportunities.filter((opportunity) => {
    if (!opportunity.program_id) return true;
    const packetSummary = packetSummaryByProgramId.get(opportunity.program_id);
    return Boolean(
      packetSummary &&
        (packetSummary.attentionCount > 0 || packetSummary.linkedReportCount === 0)
    );
  });
  const opportunityQueueItems = queuedOpportunities
    .slice(0, 5)
    .map((opportunity) => {
      const packetSummary = opportunity.program_id
        ? packetSummaryByProgramId.get(opportunity.program_id)
        : null;
      const recommendedReport = packetSummary?.recommendedReport ?? null;

      return {
        key: opportunity.id,
        href: recommendedReport
          ? getReportNavigationHref(
              recommendedReport.id,
              recommendedReport.packetFreshness.label
            )
          : opportunity.program_id
            ? `/programs/${opportunity.program_id}`
            : "/programs",
        title: opportunity.title,
        subtitle: opportunity.program
          ? `Program ${opportunity.program.title}`
          : "No linked program",
        detail: recommendedReport
          ? recommendedReport.packetFreshness.detail
          : opportunity.program_id
            ? "The linked program has no reports yet. Open the program to create or attach the first one."
            : "Link this opportunity to a program so you can see, in one place, which reports are ready and what is still outstanding.",
        badges: [
          { label: formatFundingOpportunityStatusLabel(opportunity.opportunity_status) },
          { label: formatFundingOpportunityDecisionLabel(opportunity.decision_state) },
          ...(packetSummary
            ? [
                { label: "Program reports", value: packetSummary.linkedReportCount },
                ...(packetSummary.attentionCount > 0
                  ? [{ label: "Reports needing work", value: packetSummary.attentionCount }]
                  : []),
              ]
            : []),
        ],
      };
    });
  const openOpportunityCount = fundingOpportunities.filter((opportunity) => opportunity.opportunity_status === "open").length;
  const upcomingOpportunityCount = fundingOpportunities.filter((opportunity) => opportunity.opportunity_status === "upcoming").length;
  // A pursued call with a recorded award is committed money, not likely money, the
  // same as on the project page. Only awards naming a pursued call can change the total.
  const pursuedCallIds = likelyFundingOpportunities(fundingOpportunities, []).map((opportunity) => opportunity.id);
  const awardLinksResult =
    pursuedCallIds.length > 0 && !fundingOpportunitiesUnreadable
      ? await supabase
          .from("funding_awards")
          .select("funding_opportunity_id", { count: "exact" })
          .eq("workspace_id", membership.workspace_id)
          .in("funding_opportunity_id", pursuedCallIds)
      : { data: [], error: null, count: 0 };
  // A failed or cut-short read cannot say which calls have an award.
  const awardLinksUnreadable =
    reads.check("awards recorded for funding calls", awardLinksResult) ||
    awardLinksResult.count !== (awardLinksResult.data ?? []).length;
  const pursuedDollars = summarizePursuedDollars(fundingOpportunities, awardLinksResult.data ?? []);

  return (
    <section className="module-page">
      {reads.any ? (
        <div className="mb-6">
          <StateBlock
            tone="danger"
            title="Some program records unavailable"
            description={`${reads.describe()} ${reads.messages().join(" · ")}`}
          />
        </div>
      ) : null}

      <PageHeader
        title={navLabel("/programs")}
        description="Prepare agency work programs and track funding cycles, submissions and linked projects."
        actions={
          canWrite ? (
            // The id stays on this wrapper, which the page owns, so links to
            // #create-program still land on the button.
            <div id="create-program" className="scroll-mt-24">
              <ProgramCreator projects={projectsData ?? []} calendar={workspaceCalendar} />
            </div>
          ) : undefined
        }
      >
        <FigureRow
          label="Programming figures"
          figures={[
            {
              label: "Programs",
              value: programsUnreadable ? "—" : typedPrograms.length,
              note: programsUnreadable ? "Could not be read, so unknown, not zero." : null,
            },
            {
              label: "Active",
              value: programsUnreadable ? "—" : activeCount,
              note: programsUnreadable ? "Unavailable while programs cannot be read." : `${rtipStipCount} tied to RTIP or STIP`,
            },
            {
              label: "Ready to submit",
              value: programsUnreadable || rowBasisUnreadable ? "—" : readyCount,
              note: programsUnreadable || rowBasisUnreadable ? "Linked records could not be read, so unknown, not zero." : null,
            },
            {
              label: "Reports needing work",
              value: programsUnreadable || rowBasisUnreadable ? "—" : packetAttentionProgramCount,
              note: programsUnreadable || rowBasisUnreadable ? "Reports could not be read, so unknown, not zero." : null,
            },
          ]}
        />
      </PageHeader>

      <article id="work-programs" className="module-section-surface scroll-mt-24" aria-labelledby="work-programs-title">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 id="work-programs-title" className="module-section-title">Work programs and measure funds</h2>
          </div>
        </div>

        {programsUnreadable || workProgramsUnreadable ? (
          <div className="mt-5">
            <StateBlock
              tone="danger"
              title="Work programs unavailable"
              description="This is not a finding that you have none. Try again."
            />
          </div>
        ) : null}
        {programDoors.length > 0 ? (
          <ul className="module-record-list mt-5" aria-label="Work programs and measure funds">
            {programDoors.map((door) => (
              <li key={door.key} className="module-record-row">
                <div className="module-record-kicker">
                  <StatusBadge tone="info">{door.kind}</StatusBadge>
                  {door.state ? (
                    <StatusBadge tone={door.state === "Adopted" ? "success" : "neutral"}>{door.state}</StatusBadge>
                  ) : null}
                </div>
                <Link href={door.href} className="module-record-title text-[1.05rem] hover:text-primary hover:underline">
                  {door.title}
                </Link>
              </li>
            ))}
          </ul>
        ) : programsUnreadable || workProgramsUnreadable ? null : (
          <p className="mt-3 text-sm text-muted-foreground">
            None yet. To start a work program, add a program with the type Overall Work Program (OWP/UPWP).
          </p>
        )}
      </article>

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Cycle list</h2>
            <p className="module-section-description">
              Filter by status, funding type, or linked project, then open a cycle.
            </p>
          </div>
          <span className="module-inline-item">
            <FolderKanban className="h-3.5 w-3.5" />
            <strong>{programsUnreadable ? "—" : typedPrograms.length}</strong> total
          </span>
        </div>

        {programsUnreadable ? (
          <div className="mt-5">
            <StateBlock
              tone="danger"
              title="Programming cycles unavailable"
              description="This page could not read the programs here, so it cannot list them and cannot say whether any exist. This is not a finding that you have none, and nothing has been deleted. Try again, and if it keeps happening tell whoever installed OpenPlan for your agency."
            />
          </div>
        ) : typedPrograms.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              title={emptyProgramCatalogTitle}
              description={emptyProgramCatalogDescription}
            />
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <ReportPacketCommandQueue
              title="Report preparation priorities"
              description="The most pressing report work across your programming cycles, ahead of the full list below."
              total={packetQueuePrograms.length}
              items={packetQueuePrograms.slice(0, 5).map((program) => ({
                key: program.id,
                href: program.packetSummary.recommendedReport
                  ? getReportNavigationHref(
                      program.packetSummary.recommendedReport.id,
                      program.packetSummary.recommendedReport.packetFreshness.label
                    )
                  : `/programs/${program.id}`,
                title: program.title,
                subtitle: program.packetSummary.recommendedReport
                  ? program.packetSummary.recommendedReport.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
                    ? `First action: refresh ${program.packetSummary.recommendedReport.title ?? "the report"}`
                    : program.packetSummary.recommendedReport.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
                      ? `First action: generate ${program.packetSummary.recommendedReport.title ?? "the report"}`
                      : `First action: review ${program.packetSummary.recommendedReport.title ?? "the report"}`
                  : `First action: create the first report for ${program.title}`,
                detail: program.packetSummary.recommendedReport
                  ? program.packetSummary.recommendedReport.packetFreshness.detail
                  : "No reports are linked yet. Open the program to attach or create the first one.",
                badges: [
                  { label: "Reports", value: program.packetSummary.linkedReportCount },
                  ...(program.packetSummary.attentionCount > 0
                    ? [{ label: "Attention", value: program.packetSummary.attentionCount }]
                    : []),
                ],
              }))}
              emptyLabel="No report work is waiting on your programs right now."
            />

            <div className="module-record-list">
            {typedPrograms.map((program) => (
              <CartographicSelectionLink
                key={program.id}
                href={`/programs/${program.id}`}
                className="module-record-row is-interactive group block"
                selection={{
                  kind: "report",
                  title: program.title,
                  kicker: `${formatProgramTypeLabel(program.program_type)} · ${formatProgramStatusLabel(program.status)}`,
                  avatarChar: program.title[0],
                  meta: [{ label: "readiness", value: program.readiness.label }],
                }}
              >
                <div className="module-record-head">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={programStatusTone(program.status)}>
                        {formatProgramStatusLabel(program.status)}
                      </StatusBadge>
                      <StatusBadge tone="info">{formatProgramTypeLabel(program.program_type)}</StatusBadge>
                      {rowBasisUnreadable ? (
                        <StatusBadge tone="warning">Readiness unavailable</StatusBadge>
                      ) : (
                        <StatusBadge tone={program.readiness.tone}>{program.readiness.label}</StatusBadge>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title text-[1.05rem] transition group-hover:text-primary">
                          {program.title}
                        </h3>
                        <p className="module-record-stamp">Updated {formatWorkspaceRecordTime(program.updated_at, workspaceCalendar)}</p>
                      </div>
                      <p className="module-record-summary line-clamp-2">
                        {program.summary ||
                          (rowBasisUnreadable
                            ? "No summary on file. No verdict is shown here, because the linked projects and reports it is worked out from could not be read. That is missing information, not a bad result."
                            : program.workflow.reason)}
                      </p>
                    </div>
                  </div>

                  <ArrowRight className="mt-0.5 h-4.5 w-4.5 text-muted-foreground transition group-hover:text-primary" />
                </div>

                <div className="module-record-meta">
                  <span className="module-record-chip">Cycle {program.cycle_name}</span>
                  <span className="module-record-chip">
                    {formatProgramFundingClassificationLabel(program.funding_classification)}
                  </span>
                  <span className="module-record-chip">Window {formatFiscalWindow(program.fiscal_year_start, program.fiscal_year_end)}</span>
                  {program.project ? (
                    <span className="module-record-chip">Project {program.project.name}</span>
                  ) : null}
                  {rowBasisUnreadable || (program.project && program.linkageCounts.relatedProjects === 1) ? null : (
                    <span className="module-record-chip">Projects {program.linkageCounts.relatedProjects}</span>
                  )}
                  <span className="module-record-chip">Program lead {program.owner_label ?? "Not set"}</span>
                  <span className="module-record-chip">Program frequency {program.cadence_label ?? "Not set"}</span>
                  {rowBasisUnreadable ? (
                    <span className="module-record-chip">Linkage counts unavailable</span>
                  ) : (
                    <>
                      <span className="module-record-chip">Plans {program.linkageCounts.plans}</span>
                      <span className="module-record-chip">Reports {program.linkageCounts.reports}</span>
                      <span className="module-record-chip">Campaigns {program.linkageCounts.engagementCampaigns}</span>
                    </>
                  )}
                  {!rowBasisUnreadable && program.packetSummary.attentionCount > 0 ? (
                    <span className="module-record-chip">Packet attention {program.packetSummary.attentionCount}</span>
                  ) : null}
                  {program.packetSummary.refreshRecommendedCount > 0 ? (
                    <span className="module-record-chip">Refresh {program.packetSummary.refreshRecommendedCount}</span>
                  ) : null}
                  {program.packetSummary.noPacketCount > 0 ? (
                    <span className="module-record-chip">No packet {program.packetSummary.noPacketCount}</span>
                  ) : null}
                </div>

                <div className="mt-3 border-t border-border/70 pt-3">
                  <p className="text-label font-semibold text-muted-foreground">
                    Next report step
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {program.packetSummary.recommendedReport
                      ? program.packetSummary.recommendedReport.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
                        ? `Refresh ${program.packetSummary.recommendedReport.title ?? "the report"}`
                        : program.packetSummary.recommendedReport.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
                          ? `Generate ${program.packetSummary.recommendedReport.title ?? "the report"}`
                          : `Review ${program.packetSummary.recommendedReport.title ?? "the report"}`
                      : "Create the first report"}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {program.packetSummary.recommendedReport
                      ? program.packetSummary.recommendedReport.packetFreshness.detail
                      : "No reports linked yet. Open the program to attach or create the first one."}
                  </p>
                </div>
              </CartographicSelectionLink>
            ))}
            </div>
          </div>
        )}
      </article>

      <div className={canWrite ? "grid gap-6 xl:grid-cols-[0.92fr_1.08fr]" : undefined}>
        {canWrite ? (
          <FundingOpportunityCreator
            programs={typedPrograms.map((program) => ({ id: program.id, title: program.title }))}
            projects={(projectsData ?? []).map((project) => ({ id: project.id, name: project.name }))}
            calendar={workspaceCalendar}
            title="New funding opportunity"
            description="Keep open and upcoming calls visible, even before you have set up the grant itself."
          />
        ) : null}

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="module-section-title">Active and upcoming opportunities</h2>
              <p className="module-section-description">
                Track open calls, their timing, who owns them, and the programs and projects they belong to.
              </p>
            </div>
            <span className="module-inline-item">
              <CalendarClock className="h-3.5 w-3.5" />
              <strong>{fundingOpportunitiesUnreadable ? "\u2014" : fundingOpportunities.length}</strong> tracked
            </span>
          </div>

          <div className="mt-5">
            <FigureRow
              label="Funding call figures"
              figures={[
                {
                  label: "Open now",
                  value: fundingOpportunitiesUnreadable ? "—" : openOpportunityCount,
                  note: fundingOpportunitiesUnreadable ? "Unavailable while funding calls cannot be read." : null,
                },
                {
                  label: "Upcoming",
                  value: fundingOpportunitiesUnreadable ? "—" : upcomingOpportunityCount,
                  note: fundingOpportunitiesUnreadable ? "Unavailable while funding calls cannot be read." : null,
                },
                {
                  // A failed read used to print $0 here, which reads as a finding.
                  label: "Likely dollars",
                  value: fundingOpportunitiesUnreadable || awardLinksUnreadable
                    ? "—"
                    : formatMoney(pursuedDollars.amount, { precision: "whole", absent: "Not set" }),
                  note: fundingOpportunitiesUnreadable
                    ? "Unavailable while funding calls cannot be read."
                    : awardLinksUnreadable
                      ? "Unavailable while awards cannot be read."
                      : `${pursuedDollars.note} ${ROUNDED_MONEY_NOTE}`,
                },
                {
                  label: "Missing a report",
                  value: fundingOpportunitiesUnreadable || rowBasisUnreadable ? "—" : opportunityPacketRiskCount,
                  note:
                    fundingOpportunitiesUnreadable || rowBasisUnreadable
                      ? "Could not be read, so unknown, not zero."
                      : null,
                },
              ]}
            />
          </div>

          {fundingOpportunitiesUnreadable ? (
            <div className="mt-5">
              <StateBlock
                tone="danger"
                title="Funding opportunities unavailable"
                description="This page could not read the funding opportunities here, so it cannot list them and cannot say whether any are logged. This is not a finding that you have none, and nothing has been deleted. Try again, and if it keeps happening tell whoever installed OpenPlan for your agency."
              />
            </div>
          ) : fundingOpportunities.length === 0 ? (
            <div className="mt-5">
              <EmptyState
                title="No recorded funding opportunities"
                description={canWrite ? "Log the first one, so open calls and upcoming cycles sit beside your programs." : undefined}
              />
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <ReportPacketCommandQueue
                title="Opportunities with report needs"
                description="Open or upcoming calls whose program still needs a report written or refreshed."
                total={queuedOpportunities.length}
                items={opportunityQueueItems}
                emptyLabel="No opportunity is waiting on a report right now."
              />

              <div className="module-record-list">
              {fundingOpportunities.map((opportunity) => (
                <div key={opportunity.id} className="module-record-row">
                  <div className="module-record-head">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        <StatusBadge tone={fundingOpportunityStatusTone(opportunity.opportunity_status)}>
                          {formatFundingOpportunityStatusLabel(opportunity.opportunity_status)}
                        </StatusBadge>
                        <StatusBadge tone={fundingOpportunityDecisionTone(opportunity.decision_state)}>
                          {formatFundingOpportunityDecisionLabel(opportunity.decision_state)}
                        </StatusBadge>
                        {opportunity.program ? (
                          <StatusBadge tone="info">{opportunity.program.title}</StatusBadge>
                        ) : (
                          <StatusBadge tone="neutral">No linked program</StatusBadge>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <h3 className="module-record-title text-[1.05rem]">{opportunity.title}</h3>
                          <p className="module-record-stamp">Updated {formatWorkspaceRecordTime(opportunity.updated_at, workspaceCalendar)}</p>
                        </div>
                        <p className="module-record-summary line-clamp-2">
                          {opportunity.summary || "No summary on file yet for this funding opportunity."}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="module-record-meta">
                    <span className="module-record-chip">Agency {opportunity.agency_name ?? "Not set"}</span>
                    <span className="module-record-chip">Lead contact {opportunity.owner_label ?? "Not set"}</span>
                    <span className="module-record-chip">Application frequency {opportunity.cadence_label ?? "Not set"}</span>
                    <span className="module-record-chip">Likely {formatMoney(opportunity.expected_award_amount, { precision: "whole", absent: "Not set" })}</span>
                    <span className="module-record-chip">Opens {formatDeadline(opportunity.opens_at, "opens", calendar.timeZone)}</span>
                    <span className="module-record-chip">Closes {formatDeadline(opportunity.closes_at, "closes", calendar.timeZone)}</span>
                    <span className="module-record-chip">Decision due {formatDeadline(opportunity.decision_due_at, "decision", calendar.timeZone)}</span>
                    <span className="module-record-chip">Project {opportunity.project?.name ?? "None"}</span>
                    {opportunity.program_id && packetSummaryByProgramId.get(opportunity.program_id)?.attentionCount ? (
                      <span className="module-record-chip">
                        Packet attention {packetSummaryByProgramId.get(opportunity.program_id)?.attentionCount}
                      </span>
                    ) : null}
                    {opportunity.program_id && packetSummaryByProgramId.get(opportunity.program_id)?.linkedReportCount === 0 ? (
                      <span className="module-record-chip">No program packet</span>
                    ) : null}
                    {!opportunity.program_id ? (
                      <span className="module-record-chip">Program link needed</span>
                    ) : null}
                  </div>
                </div>
              ))}
              </div>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
