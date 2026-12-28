import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import type { ProjectRow } from "@/app/(app)/projects/[projectId]/_components/_types";
import { buildProjectControlsSummary } from "@/lib/projects/controls";

/**
 * The board's words for submittal counts, built by the real summary.
 *
 * A sent packet is with its reviewer. It is not overdue to send and not
 * upcoming, so the board names it apart and its counts add up to the total.
 * NOW is March 10; the packet was due ten days earlier.
 *
 * Blind category: only the summary cards and the deadline list are read here.
 * The record rows below them are rendered empty.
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

function renderBoard(milestones: Records[0], submittals: Records[1]) {
  const summary = buildProjectControlsSummary(milestones, submittals, [], undefined, "2026-03-10T00:00:00.000Z");
  render(
    <ProjectDeliveryBoard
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
      milestones={[]}
      prioritizedMilestones={[]}
      projectSubmittalsPending={false}
      submittals={[]}
      prioritizedSubmittals={[]}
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
    expect(card("Control deadlines")).toBe("Control deadlines1" + "0 overdue · 0 upcoming · 1 with reviewer.");
    // One item is listed, and the badge above it counts that item.
    expect(listBadge("1 with reviewer")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/agency response/);
  });

  it("calls a late draft overdue to send", () => {
    renderBoard([], [packet("draft")] as Records[1]);

    expect(card("Pending submittals")).toBe("Pending submittals1" + "1 overdue to send.");
    expect(card("Control deadlines")).toBe("Control deadlines1" + "1 overdue · 0 upcoming.");
    expect(listBadge("1 overdue")).toBeInTheDocument();
  });

  it("counts work this agency still owes first when a packet is also with the reviewer", () => {
    renderBoard(
      [{ id: "milestone-next", title: "Design review", status: "scheduled", target_date: "2026-03-20" }] as Records[0],
      [packet("submitted")] as Records[1]
    );

    expect(card("Control deadlines")).toBe("Control deadlines2" + "0 overdue · 1 upcoming · 1 with reviewer.");
    expect(listBadge("1 upcoming")).toBeInTheDocument();
  });
});
