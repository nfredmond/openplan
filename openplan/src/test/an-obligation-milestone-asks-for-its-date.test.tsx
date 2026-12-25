import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { loadProjectScheduleLanes } from "@/app/(app)/projects/[projectId]/_components/_record-lanes";
import { RecordStatusAdvanceButton } from "@/components/projects/record-status-advance-button";
import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { AWARD_MIRRORED, buildDb, createFakeSupabase, NOW, P1, WS_A } from "./helpers/fake-my-work-tables";

/** KI-2026-11-16-140: completing an obligation milestone asks for the date it was obligated. */
describe("the obligation milestone status control", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks for the date before completing, then sends it", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" completeNeedsDate />);

    fireEvent.change(screen.getByLabelText("Set milestone status"), { target: { value: "complete" } });
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Date obligated"), { target: { value: "2026-03-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save date and complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ recordType: "milestone", status: "complete", actualDate: "2026-03-15" });
  });

  it("completes any other milestone without asking", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" />);

    fireEvent.change(screen.getByLabelText("Set milestone status"), { target: { value: "complete" } });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText("Date obligated")).toBeNull();
  });
});

describe("the obligation milestone on the Delivery tab once its award is obligated", () => {
  async function renderBoard(obligatedOn: string | null, milestone: Record<string, unknown> = {}, canWrite = true) {
    const db = buildDb();
    db.funding_awards.find((row) => row.id === AWARD_MIRRORED)!.obligated_on = obligatedOn;
    db.project_milestones = db.project_milestones
      .filter((row) => row.id === "m-obligation")
      .map((row) => ({ ...row, status: "scheduled", actual_date: null, phase_code: "programming", handoff_origin_revision_id: null, ...milestone }));
    const { milestones } = await loadProjectScheduleLanes(createFakeSupabase(db).client as never, P1, new ReadFailureLog());
    expect(milestones).toHaveLength(1);
    const summary = buildProjectControlsSummary(milestones, [], [], null, NOW);
    render(
      <ProjectDeliveryBoard
        project={{ id: P1, workspace_id: WS_A, name: "Corridor" } as never}
        projectControlsSummary={summary}
        invoiceSummary={summary.invoiceSummary}
        recommendedReport={null}
        firstBlockedMilestone={null}
        firstOverdueMilestone={null}
        firstOverdueSubmittal={null}
        firstOverdueInvoice={null}
        projectMilestonesPending={false}
        milestones={milestones}
        prioritizedMilestones={milestones}
        projectSubmittalsPending={false}
        submittals={[]}
        prioritizedSubmittals={[]}
        projectInvoicesPending={false}
        projectInvoices={[]}
        prioritizedProjectInvoices={[]}
        deliverables={[]}
        budgetSummaryByDeliverableId={new Map()}
        assigneeRoster={{ ok: true, members: [] }}
        deliverableAssigneeColumnPending={false}
        canWrite={canWrite}
      />
    );
  }

  it.each([null, "2026-04-10"])("shows a read-only member the milestone without a control (obligated %s)", async (obligatedOn) => {
    await renderBoard(obligatedOn, {}, false);
    expect(screen.queryByLabelText("Set milestone status")).toBeNull();
    expect(screen.queryByRole("link", { name: "Change the date" })).toBeNull();
    expect(screen.queryAllByText(/Complete because the award is obligated/)).toHaveLength(obligatedOn ? 1 : 0);
  });

  it("points to the award's date instead of offering a status that would not show", async () => {
    await renderBoard("2026-04-10");
    expect(screen.queryByLabelText("Set milestone status")).toBeNull();
    expect(screen.getByText(/Complete because the award is obligated/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Change the date" }).getAttribute("href")).toBe("?tab=funding");
  });

  it("keeps the status control while the award has no obligated date", async () => {
    await renderBoard(null);
    expect((screen.getByLabelText("Set milestone status") as HTMLSelectElement).value).toBe("scheduled");
    expect(screen.queryByText(/Complete because the award is obligated/)).toBeNull();
  });

  it("still takes the outcome of a milestone the award's conditions created, with its date", async () => {
    await renderBoard("2026-04-10", { handoff_origin_revision_id: "revision-1" });
    const control = screen.getByLabelText("Set milestone status") as HTMLSelectElement;
    expect(control.value).toBe("scheduled");
    fireEvent.change(control, { target: { value: "complete" } });
    expect(screen.getByLabelText("Date obligated")).toBeTruthy();
  });
});
