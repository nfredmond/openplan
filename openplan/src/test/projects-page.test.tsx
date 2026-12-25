vi.mock("server-only", () => ({}));
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { render, screen } from "@testing-library/react";
import { within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REPORT_EVIDENCE_CASES } from "./helpers/report-evidence-cases";

const createClientMock = vi.fn();
/** Set to make every packet read as current, so only a hold can need attention. */
const packets = vi.hoisted(() => ({ allCurrent: false }));
vi.mock("@/lib/reports/packet-freshness-loader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/packet-freshness-loader")>();
  return { ...actual, loadReportPacketFreshness: async (_client: unknown, options: Parameters<typeof actual.loadReportPacketFreshness>[1]) => {
    const reports = await reportsOrderMock.mock.results[0]?.value;
    const projects = await projectsOrderMock.mock.results.at(-1)?.value;
    const artifacts = await reportArtifactsOrderMock();
    const projectRows = Array.isArray(projects?.data) ? projects.data : projects?.data ? [projects.data] : [];
    const db: Db = {
      reports: (reports?.data ?? []).map((row: Record<string, unknown>) => ({
        report_type: "project_status", metadata_json: {}, ...row,
        workspace_id: options.workspaceId, project_id: row.project_id ?? options.projectId,
      })),
      projects: projectRows,
      report_artifacts: (artifacts?.data ?? []).map((row: Record<string, unknown>, index: number) => ({ id: `artifact-${index}`, ...row })),
      safety_crash_ingests: [],
    };
    const loaded = await actual.loadReportPacketFreshness(createFakeSupabase(db, artifacts?.error ? { reports: artifacts.error.message } : {}).client, options);
    if (!packets.allCurrent) return loaded;
    return { ...loaded, entries: loaded.entries.map((entry) => ({ ...entry,
      freshness: { label: "Packet current" as const, tone: "success" as const, detail: "The packet matches the report." } })) };
  } };
});

const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

const projectsOrderMock = vi.fn();
// The list is read page by page, so the mock answers `.order().order().range()`
// from one snapshot of what `projectsOrderMock` resolves to.
const projectsEqMock = vi.fn((_column?: string, _value?: string) => {
  let snapshot: { data: unknown[] | null; error: { message: string } | null } | undefined;
  const query = { order: () => query, range: async (from: number, to: number) => {
    snapshot ??= await projectsOrderMock();
    return { ...snapshot, data: snapshot?.data?.slice(from, to + 1) ?? null };
  } };
  return query;
});
const projectsSelectMock = vi.fn((_columns?: string) => ({ eq: projectsEqMock }));

const reportsOrderMock = vi.fn();
const reportsInMock = vi.fn(() => ({ order: reportsOrderMock }));
const reportsSelectMock = vi.fn(() => ({
  in: reportsInMock,
  eq: () => {
    let snapshot: { data: unknown[] | null; error: null } | undefined;
    const query = { order: () => query, range: async (from: number, to: number) => {
      snapshot ??= await reportsOrderMock();
      return { ...snapshot, data: snapshot?.data?.slice(from, to + 1) ?? null };
    } };
    return query;
  },
}));

const projectRtpLinksInMock = vi.fn();
const projectRtpLinksSelectMock = vi.fn(() => ({ in: projectRtpLinksInMock }));

const reportArtifactsOrderMock = vi.fn();
const reportArtifactsInMock = vi.fn(() => ({ order: reportArtifactsOrderMock }));
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const aerialMissionsInMock = vi.fn();
const aerialMissionsSelectMock = vi.fn(() => ({ in: aerialMissionsInMock }));

const aerialPackagesInMock = vi.fn();
const aerialPackagesSelectMock = vi.fn(() => ({ in: aerialPackagesInMock }));

const portfolioImportsLimitMock = vi.fn();
const portfolioImportsOrderMock = vi.fn(() => ({ limit: portfolioImportsLimitMock }));
const portfolioImportsEqMock = vi.fn(() => ({ order: portfolioImportsOrderMock }));
const portfolioImportsSelectMock = vi.fn(() => ({ eq: portfolioImportsEqMock }));

/**
 * The portfolio table's six batched lanes (2026-08-11) read five further
 * tables, plus a second, narrower projection of `projects` for the stated
 * budget. This file's assertions are all about the CARDS, so those lanes answer
 * empty here — `project-portfolio.test.ts` is where their rows and filters are
 * exercised, and `the-portfolio-table-is-reachable.test.tsx` is where the table
 * itself is rendered from real rows.
 */
const PORTFOLIO_LANE_TABLES = [
  "project_deliverables",
  "project_milestones",
  "project_submittals",
  "project_spend_entries",
  "client_invoices",
];

function emptyLaneBuilder() {
  const builder: Record<string, unknown> = {
    then: <T,>(resolve: (value: { data: unknown[]; error: null }) => T) =>
      Promise.resolve(resolve({ data: [], error: null })),
  };
  for (const method of ["select", "eq", "in", "order", "range"]) {
    builder[method] = () => builder;
  }
  return builder;
}

const fromMock = vi.fn((table: string) => {
  if (PORTFOLIO_LANE_TABLES.includes(table)) {
    return { select: () => emptyLaneBuilder() };
  }
  if (table === "projects") {
    // Two projections of one table: the card list's, and the portfolio
    // loader's `id, budget_amount`. Discriminated on the column that only the
    // second one asks for.
    return {
      select: (columns: string) =>
        columns.includes("budget_amount") ? emptyLaneBuilder() : projectsSelectMock(columns),
    };
  }
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "project_rtp_cycle_links") {
    return { select: projectRtpLinksSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "aerial_missions") {
    return { select: aerialMissionsSelectMock };
  }
  if (table === "aerial_evidence_packages") {
    return { select: aerialPackagesSelectMock };
  }
  if (table === "project_portfolio_import_batches") {
    return { select: portfolioImportsSelectMock };
  }

  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
  // The work-plan applier beside the portfolio table is a client component.
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...props }: ComponentPropsWithoutRef<"a"> & { href: string; prefetch?: boolean }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/components/projects/project-workspace-creator", () => ({
  ProjectWorkspaceCreator: () => <div data-testid="project-workspace-creator" />,
}));

vi.mock("@/components/workspaces/workspace-membership-required", () => ({
  WorkspaceMembershipRequired: () => <div data-testid="workspace-membership-required" />,
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

import ProjectsPage from "@/app/(app)/projects/page";

async function renderPage() {
  render(await ProjectsPage({ searchParams: Promise.resolve({}) }));
}

describe("ProjectsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    packets.allCurrent = false;

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "owner" },
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot" },
    });

    projectsOrderMock.mockResolvedValue({
      data: [
        {
          id: "project-1",
          workspace_id: "workspace-1",
          name: "Downtown Mobility Plan",
          summary: "Corridor safety and access package.",
          status: "active",
          plan_type: "corridor_plan",
          delivery_phase: "analysis",
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T21:10:00.000Z",
          workspaces: {
            name: "OpenPlan QA",
            plan: "starter",
            created_at: "2026-03-28T18:00:00.000Z",
          },
        },
        {
          id: "project-2",
          workspace_id: "workspace-2",
          name: "Uptown Access Study",
          summary: null,
          status: "draft",
          plan_type: "area_plan",
          delivery_phase: "scoping",
          created_at: "2026-03-27T18:00:00.000Z",
          updated_at: "2026-03-27T21:10:00.000Z",
          workspaces: {
            name: "OpenPlan Pilot",
            plan: "pilot",
            created_at: "2026-03-27T18:00:00.000Z",
          },
        },
        {
          id: "project-3",
          workspace_id: "workspace-3",
          name: "Eastside Funding Strategy",
          summary: "Candidate package with modeled alternatives already compared.",
          status: "active",
          plan_type: "grant_strategy",
          delivery_phase: "funding",
          created_at: "2026-03-26T18:00:00.000Z",
          updated_at: "2026-03-26T21:10:00.000Z",
          workspaces: {
            name: "OpenPlan Delivery",
            plan: "pilot",
            created_at: "2026-03-26T18:00:00.000Z",
          },
        },
      ],
      error: null,
    });

    reportsOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Downtown Safety Packet",
          status: "generated",
          updated_at: "2026-03-28T21:10:00.000Z",
          generated_at: null,
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          project_id: "project-1",
          title: "Board Packet",
          status: "generated",
          updated_at: "2026-03-28T19:00:00.000Z",
          generated_at: "2026-03-28T19:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-3",
          project_id: "project-3",
          title: "Eastside Grant Packet",
          status: "generated",
          updated_at: "2026-03-26T21:10:00.000Z",
          generated_at: "2026-03-26T21:10:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      error: null,
    });

    projectRtpLinksInMock.mockResolvedValue({ data: [], error: null });
    aerialMissionsInMock.mockResolvedValue({ data: [], error: null });
    aerialPackagesInMock.mockResolvedValue({ data: [], error: null });
    portfolioImportsLimitMock.mockResolvedValue({
      data: [
        {
          id: "import-1",
          source_sha256: "a".repeat(64),
          row_count: 4,
          created_count: 2,
          skipped_count: 1,
          conflicted_count: 1,
          invalid_count: 0,
          previously_created_count: 0,
          imported_at: "2026-08-25T16:00:00.000Z",
          source_document: { title: "Capital programme", original_filename: "projects.csv" },
        },
      ],
      error: null,
    });

    reportArtifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  scenarioSetId: "scenario-set-1",
                  scenarioSetTitle: "Downtown alternatives",
                  baselineLabel: "Existing conditions",
                  comparisonSnapshots: [
                    {
                      comparisonSnapshotId: "comparison-1",
                      status: "ready",
                      candidateEntryLabel: "Protected bike package",
                      indicatorDeltaCount: 4,
                      updatedAt: "2026-03-28T19:30:00.000Z",
                    },
                  ],
                },
              ],
              evidenceChainSummary: {
                linkedRunCount: 2,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 3,
                totalProjectRecordCount: 5,
                engagementLabel: "Active",
                engagementItemCount: 9,
                engagementReadyForHandoffCount: 4,
                stageGateLabel: "Hold present",
                stageGatePassCount: 1,
                stageGateHoldCount: 1,
                stageGateBlockedGateLabel:
                  "G02 · Agreements, Procurement, and Civil Rights Setup",
              },
            },
          },
        },
        {
          report_id: "report-2",
          generated_at: "2026-03-28T19:00:00.000Z",
          metadata_json: {
            sourceContext: {
              evidenceChainSummary: {
                linkedRunCount: 1,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 2,
                totalProjectRecordCount: 3,
                engagementLabel: "Active",
                engagementItemCount: 4,
                engagementReadyForHandoffCount: 4,
                stageGateLabel: "Complete",
                stageGatePassCount: 2,
                stageGateHoldCount: 0,
                stageGateBlockedGateLabel: null,
              },
            },
          },
        },
        {
          report_id: "report-3",
          generated_at: "2026-03-26T21:10:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  scenarioSetId: "scenario-set-2",
                  scenarioSetTitle: "Funding alternatives",
                  baselineLabel: "Current package",
                  comparisonSnapshots: [
                    {
                      comparisonSnapshotId: "comparison-2",
                      status: "ready",
                      candidateEntryLabel: "Bundled delivery scenario",
                      indicatorDeltaCount: 3,
                      updatedAt: "2026-03-26T20:55:00.000Z",
                    },
                  ],
                },
              ],
              evidenceChainSummary: {
                linkedRunCount: 1,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 1,
                totalProjectRecordCount: 2,
                engagementLabel: "Active",
                engagementItemCount: 2,
                engagementReadyForHandoffCount: 2,
                stageGateLabel: "Complete",
                stageGatePassCount: 2,
                stageGateHoldCount: 0,
                stageGateBlockedGateLabel: null,
              },
            },
          },
        },
      ],
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });


  it("scopes the project registry to the helper-selected current workspace", async () => {
    await renderPage();

    expect(loadCurrentWorkspaceMembershipMock).toHaveBeenCalledWith(expect.anything(), "user-1");
    expect(projectsEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
  });

  it("renders the real reviewed-import entry point, limits, geography warning, and durable summary", async () => {
    await renderPage();

    expect(screen.getByRole("link", { name: "Import project list" })).toHaveAttribute(
      "href",
      "#import-project-list"
    );
    expect(screen.getByRole("link", { name: "Download project workbook" })).toHaveAttribute(
      "href",
      "/api/projects/export/workbook"
    );
    expect(screen.getByRole("link", { name: "Download project workbook" })).toHaveAttribute("download");
    const mapLayer = screen.getByRole("link", { name: "Download map layer" });
    expect(mapLayer).toHaveAttribute("href", "/api/projects/export/geojson");
    expect(mapLayer).toHaveAttribute("download");
    expect(screen.getByRole("heading", { name: "Project list import" })).toBeInTheDocument();
    expect(screen.getByText(/up to 2,000 rows and 10 MiB/i)).toBeInTheDocument();
    expect(screen.getByText(/Every row starts as skip/i)).toBeInTheDocument();
    expect(screen.getByText("Capital programme")).toBeInTheDocument();
    expect(screen.getByText(/Created 2; skipped 1; conflicted 1; invalid 0/i)).toBeInTheDocument();
  });

  it("discloses an import-history read failure instead of saying there were no imports", async () => {
    portfolioImportsLimitMock.mockResolvedValueOnce({
      data: null,
      error: { message: "permission denied for project_portfolio_import_batches" },
    });

    await renderPage();

    expect(screen.getByText(/Import history could not be read/i)).toBeInTheDocument();
    expect(screen.queryByText(/No reviewed portfolio imports are recorded yet/i)).toBeNull();
  });

  it("shows the supervised pilot workspace gate when no membership exists", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({ membership: null, workspace: null });

    await renderPage();

    expect(screen.getByTestId("workspace-membership-required")).toBeInTheDocument();
    expect(projectsEqMock).not.toHaveBeenCalled();
  });
  it("surfaces report packet health on project cards", async () => {
    await renderPage();

    const reportAttention = screen
      .getAllByText("Report attention")
      .find((node) => node.className.includes("figure-row-label"))
      ?.closest(".figure-row-item") as HTMLElement;
    expect(reportAttention).toBeTruthy();
    // One report changed and the second lacks a comparable jurisdiction baseline.
    expect(within(reportAttention).getByText("2")).toBeInTheDocument();
    expect(within(reportAttention).getByText("1 report on hold")).toBeInTheDocument();

    expect(screen.getAllByText(/^Next action$/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Downtown Safety Packet/i).length).toBeGreaterThan(0);
    // A card carries ONE next-action line. The packet instruction, the gate's
    // name and the grant review are on the project page, so a card that repeats
    // them is the wall of text this list used to be.
    const downtown = screen.getByRole("heading", { name: "Downtown Mobility Plan" }).closest("a") as HTMLElement;
    expect(within(downtown).getByText("First action: refresh Downtown Safety Packet")).toBeInTheDocument();
    expect(within(downtown).getByText("On hold").parentElement).toHaveTextContent("On hold1");
    expect(within(downtown).queryByText(/Next action: open this report and regenerate the packet\./i)).toBeNull();
    expect(within(downtown).queryByText(/Blocked gate: G02/i)).toBeNull();
    expect(within(downtown).queryByText(/Grant release review/i)).toBeNull();
    expect(screen.queryByText("Workspace")).toBeNull();
    expect(screen.queryByText(/Suggested Pursue/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Modeling evidence unassessed/i).length).toBeGreaterThan(0);
    expect(screen.getByText("First action: create the first report")).toBeInTheDocument();
  });

  it("counts a report on hold as needing attention, and names that report", async () => {
    packets.allCurrent = true;
    // The held report is the older one, so the newest report is not the answer.
    const { data } = await reportsOrderMock();
    reportsOrderMock.mockClear();
    reportsOrderMock.mockResolvedValue({
      data: data.map((report: { id: string }) => report.id === "report-1" ? { ...report, updated_at: "2026-03-20T00:00:00.000Z" } : report),
      error: null,
    });
    await renderPage();

    const figure = screen
      .getAllByText("Report attention")
      .find((node) => node.className.includes("figure-row-label"))
      ?.closest(".figure-row-item") as HTMLElement;
    expect(within(figure).getByText("1")).toBeInTheDocument();
    expect(within(figure).getByText("1 report on hold")).toBeInTheDocument();

    const downtown = screen.getByRole("heading", { name: "Downtown Mobility Plan" }).closest("a") as HTMLElement;
    expect(within(downtown).getByText("Need attention").parentElement).toHaveTextContent("Need attention1");
    expect(within(downtown).getByText("First action: review governance hold in Downtown Safety Packet")).toBeInTheDocument();
  });

  it.each(REPORT_EVIDENCE_CASES)("counts actual report evidence on the project card: $label", async ({ metadata, supported }) => {
    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: ["report-1", "report-2"].map((report_id) => ({
        report_id, generated_at: "2026-03-28T20:00:00.000Z", metadata_json: metadata,
      })),
      error: null,
    });
    await renderPage();
    const card = screen.getByRole("heading", { name: "Downtown Mobility Plan" }).closest("a");
    expect(card).not.toBeNull();
    const badge = within(card as HTMLElement).queryByText("Evidence-backed");
    if (supported) {
      expect(badge?.parentElement).toHaveTextContent("Evidence-backed2");
    } else {
      expect(badge).toBeNull();
    }
  });

  /**
   * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER.
   *
   * `const { data: projectsData } = await supabase…` gave `null` for both "this
   * workspace has no projects" and "the query failed", and the registry then
   * rendered the empty-portfolio invitation ("Create your first project…") — an agency
   * being told it has no portfolio, and invited to duplicate work that already
   * exists — on the strength of a broken query.
   *
   * The success-with-nothing case is asserted alongside each failure, because
   * without it a page that always warns would pass every assertion here.
   */
  describe("a failed read is disclosed, never rendered as an answer", () => {
    it("does not render the empty-portfolio invitation when the portfolio read FAILED", async () => {
      projectsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table projects" },
      });

      await renderPage();

      expect(screen.queryByText(/Create your first project to start tracking/i)).toBeNull();
      expect(
        screen.getByText(/OpenPlan could not load the project list. Existing projects may still be on file/i)
      ).toBeInTheDocument();
      expect(screen.getByText(/Partial project list unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/This page could not read your projects\./i)).toBeInTheDocument();
      // Internal page: the operator gets the database's own message.
      expect(screen.getByText(/permission denied for table projects/i)).toBeInTheDocument();
    });

    it("still renders the empty-portfolio invitation when the read SUCCEEDS and the workspace is empty", async () => {
      projectsOrderMock.mockResolvedValueOnce({ data: [], error: null });

      await renderPage();

      expect(screen.getByText(/Create your first project to start tracking/i)).toBeInTheDocument();
      // No disclosure anywhere — otherwise the banner above proves nothing.
      expect(screen.queryByText(/Partial project list unavailable/i)).toBeNull();
      expect(screen.queryByText(/OpenPlan could not load the project list/i)).toBeNull();
    });

    it("does not say 'No report records linked yet' when the reports read FAILED", async () => {
      reportsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table reports" },
      });

      await renderPage();

      expect(screen.queryAllByText(/No reports linked yet\./i)).toEqual([]);
      expect(
        screen.getAllByText(/The reports linked to this project could not be read/i).length
      ).toBeGreaterThan(0);
      expect(screen.getByText(/could not read the reports linked to them\./i)).toBeInTheDocument();
      // The Reports chip must not assert zero either.
      expect(screen.queryByText("First action: create the first report packet")).toBeNull();
    });

    /**
     * THE HEADER TILES ARE THE LOUDEST CLAIM ON THE PAGE.
     *
     * Fixing the empty-state SENTENCE is only half of it. When the portfolio
     * read fails, `projects` is `[]`, and the summary grid at the top of the
     * page renders "Projects 0", "Active 0", "Plan types 0" and a row of zeroed
     * chips — eight confident numbers about an agency's portfolio, in the
     * largest type on the screen, derived from rows that never arrived. A
     * planner who reads "0" stops looking; that is the reassuring direction of
     * the error. The detail page already renders its unreadable counts as "—",
     * and these must do the same.
     */
    /**
     * "Projects" also appears in the breadcrumb and the intro copy, so the tile
     * has to be located by the label element the summary grid actually uses
     * rather than by the first text match.
     */
    // The header figures are one FigureRow since October 10, 2026.
    function summaryTile(label: string): HTMLElement {
      const labelNode = screen
        .getAllByText(label)
        .find((node) => node.className.includes("figure-row-label"));
      if (!labelNode) throw new Error(`no figure labelled ${label}`);
      return labelNode.closest(".figure-row-item") as HTMLElement;
    }

    const recordChip = summaryTile;

    it("shows the portfolio tiles as unknown, not as zero, when the projects read FAILED", async () => {
      projectsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table projects" },
      });

      await renderPage();

      for (const label of ["Projects", "Active"]) {
        const tile = summaryTile(label);
        expect(within(tile).getByText("—")).toBeInTheDocument();
        expect(within(tile).queryByText("0")).toBeNull();
      }

      expect(within(recordChip("RTP-linked")).getByText("—")).toBeInTheDocument();
    });

    it("still shows a real zero in the tiles when the read SUCCEEDS and the workspace is empty", async () => {
      projectsOrderMock.mockResolvedValueOnce({ data: [], error: null });

      await renderPage();

      const tile = summaryTile("Projects");
      expect(within(tile).getByText("0")).toBeInTheDocument();
      expect(within(tile).queryByText("—")).toBeNull();
    });

    it("does not zero the report chips when the REPORTS read failed", async () => {
      reportsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table reports" },
      });

      await renderPage();

      for (const label of ["Report attention"]) {
        const chip = recordChip(label);
        expect(within(chip).getByText("—")).toBeInTheDocument();
        expect(within(chip).queryByText("0")).toBeNull();
      }
    });

    it("does not tell a planner to generate a packet when the ARTIFACT read failed", async () => {
      // Every packet looks ungenerated when the artifact list cannot be read,
      // which the freshness rules turn into "First action: generate <report>" —
      // an instruction to redo work that may already exist.
      reportArtifactsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table report_artifacts" },
      });

      await renderPage();

      expect(screen.getByText(/Partial project list unavailable/i)).toBeInTheDocument();
      expect(
        screen.getByText(/could not read report packets\./i)
      ).toBeInTheDocument();
      expect(screen.getAllByText(/The retained packet and its sources could not be checked/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/Reports on hold are unknown/i)).toBeInTheDocument();
      expect(screen.queryByText("0 reports on hold")).toBeNull();
    });
  });
});
