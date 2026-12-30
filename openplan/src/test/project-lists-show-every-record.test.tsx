import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { compareDateValues, milestonePriority } from "@/lib/work/deadlines";
import {
  PROJECT_LANE_READ_BOUND,
  loadProjectRecordLanes,
  loadProjectScheduleLanes,
  type ProjectRecordLaneSupabaseLike,
} from "@/app/(app)/projects/[projectId]/_components/_record-lanes";
import { buildProjectTimelineItems } from "@/app/(app)/projects/[projectId]/_components/_timeline";
import { ProjectActivityTimeline } from "@/app/(app)/projects/[projectId]/_components/project-activity-timeline";
import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { ProjectRiskAndDecisionLog } from "@/app/(app)/projects/[projectId]/_components/project-risk-decision-log";
import { atLeast } from "@/app/(app)/projects/[projectId]/_components/record-rows";
import type { DeliverableRow, ProjectRow } from "@/app/(app)/projects/[projectId]/_components/_types";
import { ReadFailureLog } from "@/lib/ui/read-failures";

/**
 * EVERY RECORD ON A PROJECT IS READ, COUNTED AND REACHABLE.
 *
 * The milestone and submittal reads stopped at the 8 earliest dates and the
 * risk, issue, decision and meeting reads at the 6 latest changes. A project
 * with nine finished early milestones and three open late ones showed none of
 * the open ones, counted 8, and gave My Work a link to a row that was not on
 * the page.
 *
 * The fake below ORDERS and LIMITS the way PostgREST does. A fake that ignores
 * `.limit()` hands back every row whatever the loader asked for, and every
 * assertion here would pass against the old caps.
 */

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = new Date("2026-12-01T12:00:00.000Z");

type Row = Record<string, unknown>;

function makeClient(tables: Record<string, Row[]>, failTable?: string): ProjectRecordLaneSupabaseLike {
  return {
    from: (table: string) => ({
      select: () => ({
        in: (_column: string, ids: string[]) => ({
          order: () => ({
            range: async (from: number, to: number) =>
              table === failTable
                ? { data: null, error: { message: "permission denied" } }
                : { data: (tables[table] ?? []).filter((row) => ids.includes(String(row.id))).slice(from, to + 1), error: null },
          }),
        }),
        eq: () => ({
          order: (column: string, { ascending }: { ascending: boolean }) => ({
            limit: async (count: number) => {
              const sorted = [...(tables[table] ?? [])].sort((left, right) => {
                const order = String(left[column] ?? "").localeCompare(String(right[column] ?? ""));
                return ascending ? order : -order;
              });
              return { data: sorted.slice(0, count), error: null };
            },
          }),
        }),
      }),
    }),
  };
}

const day = (n: number) => String(n).padStart(2, "0");

/** Nine finished milestones with the earliest dates, then three open ones due later. */
const MILESTONES: Row[] = Array.from({ length: 12 }, (_, index) => {
  const open = index >= 9;
  return {
    id: `m-${index + 1}`,
    title: open ? `Open milestone ${index + 1}` : `Finished milestone ${index + 1}`,
    summary: null,
    milestone_type: "schedule",
    phase_code: "design",
    status: open ? "scheduled" : "complete",
    owner_label: null,
    assignee_user_id: null,
    target_date: open ? `2027-03-${day(index + 1)}` : `2026-01-${day(index + 1)}`,
    actual_date: open ? null : `2026-01-${day(index + 1)}`,
    notes: null,
    created_at: "2025-12-01T00:00:00.000Z",
  };
});

const RISKS: Row[] = Array.from({ length: 9 }, (_, index) => ({
  id: `r-${index + 1}`,
  title: `Open risk ${index + 1}`,
  description: null,
  severity: "medium",
  status: "open",
  mitigation: null,
  created_at: "2026-06-01T00:00:00.000Z",
  updated_at: `2026-06-${day(index + 1)}T00:00:00.000Z`,
}));

const DELIVERABLES: DeliverableRow[] = Array.from({ length: 8 }, (_, index) => ({
  id: `d-${index + 1}`,
  title: `Deliverable ${index + 1}`,
  summary: null,
  owner_label: null,
  assignee_user_id: null,
  due_date: null,
  // The two newest are finished, so open-first ordering has something to move.
  status: index < 2 ? "complete" : "in_progress",
  created_at: "2026-06-01T00:00:00.000Z",
}));

const PROJECT = {
  id: PROJECT_ID,
  workspace_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  name: "Corridor Study",
  delivery_phase: "design",
} as ProjectRow;

async function loadAndRender(tables: Record<string, Row[]> = {}, failTable?: string) {
  const client = makeClient({ project_milestones: MILESTONES, project_risks: RISKS, ...tables }, failTable);
  const reads = new ReadFailureLog();
  const schedule = await loadProjectScheduleLanes(client, PROJECT_ID, reads);
  const lanes = await loadProjectRecordLanes(client, PROJECT_ID, reads);
  const controlsSummary = buildProjectControlsSummary(schedule.milestones, schedule.submittals, [], null, NOW);
  // The page's own ordering: blocked, overdue, open, then complete.
  const prioritizedMilestones = [...schedule.milestones].sort(
    (left, right) =>
      milestonePriority(left, NOW, null) - milestonePriority(right, NOW, null) ||
      compareDateValues(left.target_date, right.target_date)
  );

  const view = render(
    <>
      <a href="#project-milestone-m-9">Jump to the last finished milestone</a>
      <ProjectDeliveryBoard
        projectInvoices={[]}
        project={PROJECT}
        projectControlsSummary={controlsSummary}
        invoiceSummary={controlsSummary.invoiceSummary}
        recommendedReport={null}
        firstBlockedMilestone={null}
        firstOverdueMilestone={null}
        firstOverdueSubmittal={null}
        firstOverdueInvoice={null}
        projectMilestonesPending={schedule.milestonesPending}
        milestones={schedule.milestones}
        milestonesReadFailed={schedule.milestonesReadFailed}
        prioritizedMilestones={prioritizedMilestones}
        projectSubmittalsPending={schedule.submittalsPending}
        submittals={schedule.submittals}
        submittalsReadFailed={schedule.submittalsReadFailed}
        prioritizedSubmittals={schedule.submittals}
        truncated={schedule.truncated}
        deliverables={DELIVERABLES}
        budgetSummaryByDeliverableId={new Map()}
        assigneeRoster={{ ok: true, members: [] }}
        canWrite
      />
      <ProjectRiskAndDecisionLog
        projectId={PROJECT_ID}
        workspaceId={PROJECT.workspace_id}
        canWrite
        risks={lanes.risks}
        issues={lanes.issues}
        decisions={lanes.decisions}
        meetings={lanes.meetings}
        truncated={lanes.truncated}
        calendar={{ timeZone: "UTC", source: "utc_fallback" }}
        assigneeRoster={{ ok: true, members: [] }}
      />
    </>
  );

  return { schedule, lanes, controlsSummary, view };
}

function setHash(hash: string) {
  window.history.replaceState(null, "", hash ? `#${hash}` : window.location.pathname);
}

const panel = (id: string) => document.getElementById(id) as HTMLElement;

describe("project record lists", () => {
  afterEach(() => setHash(""));

  it("reads and counts all 12 milestones and all 9 open risks", async () => {
    const { schedule, lanes, controlsSummary } = await loadAndRender();

    expect(schedule.milestones).toHaveLength(12);
    expect(schedule.truncated).toEqual({ milestones: false, submittals: false });
    expect(controlsSummary.milestoneCount).toBe(12);
    expect(controlsSummary.completedMilestoneCount).toBe(9);
    // The earliest open one, which the old cap of the 8 earliest dates never read.
    expect(controlsSummary.nextMilestone?.title).toBe("Open milestone 10");

    expect(lanes.risks).toHaveLength(9);
    expect(lanes.risks.filter((risk) => risk.status !== "closed" && risk.status !== "mitigated")).toHaveLength(9);

    const milestonesCard = screen.getByText("Milestones").closest(".module-summary-card") as HTMLElement;
    expect(within(milestonesCard).getByText("12")).toBeInTheDocument();
    expect(panel("project-risks").querySelectorAll(".module-record-row")).toHaveLength(9);
  });

  describe("work an award's current terms no longer hold", () => {
    const REVISION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const byTerms = (id: string, title: string, more: Row = {}): Row =>
      ({ ...MILESTONES[9], id, title, target_date: "2026-11-01", handoff_origin_revision_id: REVISION, ...more });
    const report = (id: string, title: string): Row => ({
      id, title, submittal_type: "progress_report", status: "draft", agency_label: null, reference_number: null, review_cycle: 1,
      due_date: "2026-11-02", submitted_at: null, notes: null, handoff_origin_revision_id: REVISION, created_at: "2025-12-01T00:00:00.000Z",
    });
    const tables = {
      project_milestones: [byTerms("m-old", "Old obligation", { status: "blocked" }), byTerms("m-now", "Current obligation")],
      active_project_milestones: [{ id: "m-now" }],
      project_submittals: [report("s-old", "Old report"), report("s-now", "Current report")],
      active_project_submittals: [{ id: "s-now" }],
    };

    it("stays listed and marked, and counts as nothing due", async () => {
      const { schedule, controlsSummary } = await loadAndRender(tables);

      expect(controlsSummary).toMatchObject({
        milestoneCount: 1, blockedMilestoneCount: 0, overdueMilestoneCount: 1, pendingSubmittalCount: 1, overdueSubmittalCount: 1,
        deadlineSummary: { totalCount: 2, overdueCount: 2 },
      });
      expect(controlsSummary.nextMilestone?.title).toBe("Current obligation");
      expect(controlsSummary.nextSubmittal?.title).toBe("Current report");

      for (const [old, now] of [["project-milestone-m-old", "project-milestone-m-now"], ["project-submittal-s-old", "project-submittal-s-now"]]) {
        expect(within(panel(old)).getByText("No longer in award terms")).toBeInTheDocument();
        // Retired submittals keep their readable history, with no way to change it.
        expect(within(panel(old)).queryAllByRole("button").map(button => button.textContent))
          .toEqual(old === "project-submittal-s-old" ? ["Review history"] : []);
        expect(within(panel(old)).queryByRole("combobox")).toBeNull();
        expect(within(panel(now)).queryByText("No longer in award terms")).toBeNull();
        expect(within(panel(now)).getAllByRole("button").length).toBeGreaterThan(0);
      }
      // Current work first, history last.
      expect([...schedule.milestones].sort((a, b) => milestonePriority(a, NOW, null) - milestonePriority(b, NOW, null)).map((row) => row.id)).toEqual(["m-now", "m-old"]);

      const timeline = buildProjectTimelineItems({
        milestones: schedule.milestones, submittals: schedule.submittals, projectInvoices: [], deliverables: [], risks: [], issues: [],
        decisions: [], meetings: [], runs: [], linkedDatasets: [], citedModelRuns: [], citedCountyRuns: [], recentGateDecisions: null,
      } as unknown as Parameters<typeof buildProjectTimelineItems>[0]);
      expect(timeline.find((item) => item.id === "milestone-m-old")?.badge).toBe("Milestone · No longer in award terms");
      expect(timeline.find((item) => item.id === "submittal-s-old")?.badge).toBe("Submittal · No longer in award terms");
    });

    it("lists nothing and counts nothing when current terms cannot be read", async () => {
      const { schedule } = await loadAndRender(tables, "active_project_milestones");

      expect(schedule).toMatchObject({ milestones: [], milestonesReadFailed: true, submittalsReadFailed: false });
      expect(screen.getByText(/^Milestones could not be read, so none are listed/)).toBeInTheDocument();
      const value = (label: string) => screen.getByText(label, { selector: ".module-summary-label" }).nextElementSibling?.textContent;
      expect([value("Milestones"), value("Overdue"), value("Deadlines"), value("Pending submittals")]).toEqual(["Unknown", "Unknown", "Unknown", "1"]);
    });
  });

  it("shows the three open milestones without expanding, and keeps the rest one click away", async () => {
    await loadAndRender();
    const milestones = panel("project-milestones");

    for (const title of ["Open milestone 10", "Open milestone 11", "Open milestone 12"]) {
      const row = within(milestones).getByText(title);
      expect(row.closest("details"), `${title} is behind the disclosure`).toBeNull();
      expect(row).toBeVisible();
    }

    const disclosure = milestones.querySelector("details") as HTMLDetailsElement;
    expect(disclosure).not.toHaveAttribute("open");
    expect(within(disclosure).getByText("Show all 12")).toBeVisible();
    // 8 on the page, the other 4 behind the control, 12 in all.
    expect(milestones.querySelectorAll(".module-record-row")).toHaveLength(12);
    expect(disclosure.querySelectorAll(".module-record-row")).toHaveLength(4);
    expect(within(disclosure).getByText("Finished milestone 9")).not.toBeVisible();
  });

  it("lists every deliverable with unfinished ones first", async () => {
    await loadAndRender();
    const deliverables = panel("project-deliverables");

    expect(deliverables.querySelectorAll(".module-record-row")).toHaveLength(8);
    const disclosure = deliverables.querySelector("details") as HTMLDetailsElement;
    expect(within(disclosure).getByText("Show all 8")).toBeVisible();
    // Six unfinished rows fill the page; the two finished ones wait behind.
    expect(within(disclosure).getByText("Deliverable 1")).toBeInTheDocument();
    expect(within(disclosure).getByText("Deliverable 2")).toBeInTheDocument();
    expect(within(deliverables).getByText("Deliverable 8").closest("details")).toBeNull();
  });

  it("names the control for what it will do: 'Show fewer' once the list is open", async () => {
    await loadAndRender();
    const summary = panel("project-milestones").querySelector("details > summary") as HTMLElement;

    // The page's stylesheet is not loaded here, so the test reads the classes
    // that swap the two labels with the list's open state.
    expect(within(summary).getByText("Show all 12")).toHaveClass("group-open:hidden");
    expect(within(summary).getByText("Show fewer")).toHaveClass("hidden", "group-open:inline");
    expect(summary.closest("details")).toHaveClass("group");
  });

  it("opens the list on arrival when the link names a row behind the control", async () => {
    setHash("project-milestone-m-9");
    await loadAndRender();

    const disclosure = panel("project-milestones").querySelector("details") as HTMLDetailsElement;
    expect(disclosure).toHaveAttribute("open");
    expect(document.getElementById("project-milestone-m-9")).toBeVisible();
    // A link into one list leaves the others closed.
    expect(panel("project-risks").querySelector("details")).not.toHaveAttribute("open");
  });

  it("opens the list when an in-page link to a hidden row is clicked", async () => {
    await loadAndRender();
    const disclosure = panel("project-milestones").querySelector("details") as HTMLDetailsElement;
    expect(disclosure).not.toHaveAttribute("open");

    fireEvent.click(screen.getByText("Jump to the last finished milestone"));

    expect(disclosure).toHaveAttribute("open");
  });

  it("says 'At least' instead of a number once a lane holds more than one read returns", async () => {
    const manyRisks = Array.from({ length: PROJECT_LANE_READ_BOUND + 1 }, (_, index) => ({
      ...RISKS[0],
      id: `r-many-${index}`,
      title: `Risk ${index}`,
    }));
    const { lanes } = await loadAndRender({ project_risks: manyRisks });

    expect(lanes.risks).toHaveLength(PROJECT_LANE_READ_BOUND);
    expect(lanes.truncated.risks).toBe(true);
    expect(lanes.truncated.issues).toBe(false);
    expect(
      within(panel("project-risks")).getByText(`Only the first ${PROJECT_LANE_READ_BOUND} are listed. Counts cover those.`)
    ).toBeInTheDocument();
    expect(within(panel("project-risks")).getByText(`Show the first ${PROJECT_LANE_READ_BOUND}`)).toBeInTheDocument();

    expect(atLeast(PROJECT_LANE_READ_BOUND, true)).toBe(`At least ${PROJECT_LANE_READ_BOUND}`);
    expect(atLeast(12, false)).toBe("12");
  });

  it("keeps the activity timeline on its own short window of each list", async () => {
    const { schedule, lanes } = await loadAndRender();
    const items = buildProjectTimelineItems({
      milestones: schedule.milestones,
      submittals: [],
      projectInvoices: [],
      deliverables: DELIVERABLES,
      risks: lanes.risks,
      issues: [],
      decisions: [],
      meetings: [],
      recentRuns: [],
      citedModelRuns: [],
      citedCountyRuns: [],
      recentGateDecisions: [],
      limit: 100,
    });

    expect(items.filter((item) => item.type === "milestone")).toHaveLength(8);
    expect(items.filter((item) => item.type === "risk")).toHaveLength(6);
    expect(items.filter((item) => item.type === "deliverable")).toHaveLength(6);
  });

  it("writes the activity timeline in labels: a gate by its name, a status in sentence case", () => {
    const none = { milestones: [], submittals: [], projectInvoices: [], deliverables: [], risks: [], issues: [], decisions: [], meetings: [], recentRuns: [], citedModelRuns: [], citedCountyRuns: [] };
    const gate = { id: "d1", gate_id: "G03_ENVIRONMENTAL_CLEARANCE", decision: "PASS", rationale: "Cleared.", decided_at: "2026-12-01T18:00:00Z" };
    const submittal = { id: "s1", title: "Plans package", status: "revise_and_resubmit", submittal_type: "ps_e", agency_label: null, notes: null, due_date: "2026-12-11" };
    const items = buildProjectTimelineItems({
      ...none,
      submittals: [submittal] as never,
      recentGateDecisions: [gate, { ...gate, id: "d2", gate_id: "G99_RETIRED" }],
      gates: [{ gateId: "G03_ENVIRONMENTAL_CLEARANCE", name: "Environmental clearance" }],
    });

    expect(items.map((item) => [item.title, item.badge, item.description])).toEqual([
      ["Plans package", "Submittal · Returned for revision", "PS&E"],
      ["Environmental clearance", "Stage gate · PASS", "Cleared."],
      ["Gate decision", "Stage gate · PASS", "Cleared."],
    ]);
  });

  it("links the run a gate decision cites from the activity timeline", () => {
    const none = { milestones: [], submittals: [], projectInvoices: [], deliverables: [], risks: [], issues: [], decisions: [], meetings: [], recentRuns: [], citedModelRuns: [], citedCountyRuns: [] };
    const gate = { id: "d1", gate_id: "G03", decision: "PASS", rationale: "Cleared.", decided_at: "2026-12-01T18:00:00Z", county_run_id: "c1" };
    render(<ProjectActivityTimeline
      timeZone="UTC"
      timelineItems={buildProjectTimelineItems({ ...none, recentGateDecisions: [gate] })}
      citedRuns={{ "countyRunId:c1": { title: "County check", href: "/county-runs/c1" } }}
    />);
    expect(screen.getByRole("link", { name: "County check" })).toHaveAttribute("href", "/county-runs/c1");
  });
});
