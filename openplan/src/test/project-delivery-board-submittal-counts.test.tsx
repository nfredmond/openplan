import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import type { MilestoneRow, ProjectRow, SubmittalRow } from "@/app/(app)/projects/[projectId]/_components/_types";
import { buildProjectControlsSummary } from "@/lib/projects/controls";

/**
 * The board's words for submittal counts, built by the real summary.
 *
 * A sent packet is with its reviewer. It is not overdue to send and not
 * upcoming, so the board names it apart and its counts add up to the total.
 * NOW is March 10; the packet was due ten days earlier.
 *
 * Blind category: only the summary cards, the deadline list and the chips on
 * one milestone and one submittal row are read here.
 */

type Records = Parameters<typeof buildProjectControlsSummary>;

// The board reads the id, workspace and phase of the project and nothing else.
const PROJECT = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  workspace_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  delivery_phase: "initiation",
} as ProjectRow;

const packet = (status: string) => ({
  id: "packet",
  title: "Authorization packet",
  status,
  due_date: "2026-02-28",
  submittal_type: "authorization",
  agency_label: "the state office",
});

function renderBoard(milestones: Records[0], submittals: Records[1], listed = false) {
  const summary = buildProjectControlsSummary(milestones, submittals, [], undefined, "2026-03-10T00:00:00.000Z");
  render(
    <ProjectDeliveryBoard
      projectInvoices={[]}
      assigneeRoster={{ ok: true, members: [] }}
      canWrite
      project={PROJECT}
      projectControlsSummary={summary}
      invoiceSummary={summary.invoiceSummary}
      recommendedReport={null}
      firstBlockedMilestone={null}
      firstOverdueMilestone={null}
      firstOverdueSubmittal={null}
      firstOverdueInvoice={null}
      projectMilestonesPending={false}
      milestones={listed ? (milestones as MilestoneRow[]) : []}
      prioritizedMilestones={listed ? (milestones as MilestoneRow[]) : []}
      projectSubmittalsPending={false}
      submittals={listed ? (submittals as SubmittalRow[]) : []}
      prioritizedSubmittals={listed ? (submittals as SubmittalRow[]) : []}
      deliverables={[]}
      budgetSummaryByDeliverableId={new Map()}
    />
  );
}

/** The words on one summary card, found by its label. */
function card(label: string): string {
  const found = screen.getByText(label).closest(".module-summary-card");
  if (!found) throw new Error(`No summary card labelled "${label}"`);
  return (found.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** The count badge beside the deadline list's heading. */
function listBadge(text: string): HTMLElement {
  const header = screen.getByRole("heading", { name: "Upcoming deadlines" }).parentElement?.parentElement;
  if (!header) throw new Error("No header row for the deadline list");
  return within(header).getByText(text);
}

describe("the delivery board's submittal counts", () => {
  it("names a sent packet as with the reviewer, so the deadline counts add up", () => {
    renderBoard([], [packet("submitted")] as Records[1]);

    expect(card("Pending submittals")).toBe("Pending submittals1" + "0 overdue to send.");
    expect(card("Deadlines")).toBe("Deadlines1" + "0 overdue · 0 upcoming · 1 with reviewer.");
    // One item is listed, and the badge above it counts that item.
    expect(listBadge("1 with reviewer")).toBeInTheDocument();
    // The row says what the packet is in words and its date as a planner writes one.
    expect(screen.getByText("Authorization for the state office")).toBeInTheDocument();
    expect(screen.getAllByText("Feb 28, 2026").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/2026-02-28|record\(s\)|deferred|control/i);
    expect(document.body.textContent).not.toMatch(/agency response/);
  });

  it("writes stored statuses, phases and types as the labels the forms offer", () => {
    const returned = { ...packet("revise_and_resubmit"), submittal_type: "progress_report", review_cycle: 2 };
    renderBoard(
      [{ id: "m", title: "Plans complete", status: "not_started", target_date: "2026-03-20", phase_code: "ps_e", milestone_type: "deliverable" }] as Records[0],
      [returned],
      true
    );
    const chips = (id: string) =>
      [...(document.getElementById(id)?.querySelectorAll(".module-record-kicker > *") ?? [])].map((chip) => chip.textContent);

    expect(chips("project-milestone-m")).toEqual(["Not started", "PS&E", "Deliverable"]);
    expect(chips("project-submittal-packet")).toEqual(["Returned for revision", "Progress report"]);
    expect(screen.getByText("PS&E · target Mar 20, 2026")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Ps E|Not Started|Revise And|ps_e|progress_report/);
  });

  it("calls a late draft overdue to send", () => {
    renderBoard([], [packet("draft")] as Records[1]);

    expect(card("Pending submittals")).toBe("Pending submittals1" + "1 overdue to send.");
    expect(card("Deadlines")).toBe("Deadlines1" + "1 overdue · 0 upcoming.");
    expect(listBadge("1 overdue")).toBeInTheDocument();
  });

  it("counts work this agency still owes first when a packet is also with the reviewer", () => {
    renderBoard(
      [{ id: "milestone-next", title: "Design review", status: "scheduled", target_date: "2026-03-20" }] as Records[0],
      [packet("submitted")] as Records[1]
    );

    expect(card("Deadlines")).toBe("Deadlines2" + "0 overdue · 1 upcoming · 1 with reviewer.");
    expect(listBadge("1 upcoming")).toBeInTheDocument();
  });
});
