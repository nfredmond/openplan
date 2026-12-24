import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { RecordEditControl } from "@/components/projects/record-edit-control";
import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { ProjectRiskAndDecisionLog } from "@/app/(app)/projects/[projectId]/_components/project-risk-decision-log";
import type {
  DeliverableRow,
  IssueRow,
  MilestoneRow,
  ProjectRow,
  RiskRow,
  SubmittalRow,
} from "@/app/(app)/projects/[projectId]/_components/_types";

/**
 * A SAVED RECORD CAN BE CORRECTED, FROM THE ROW IT SITS ON.
 *
 * Two halves. The control: it is prefilled, sends only what changed, keeps the
 * typed text when the save is refused, and offers nothing to a viewer or on a
 * row an award's terms own. The mount: each of the five lanes renders it with
 * that lane's own values, checked by saving a different field on each and
 * reading the request, so a control wired to the wrong record type or the
 * wrong row cannot pass.
 */

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const fetchMock = vi.fn();

function lastRequest(): { url: string; body: Record<string, unknown> } {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
  return { url, body: JSON.parse(init.body) as Record<string, unknown> };
}

beforeEach(() => {
  refreshMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});

describe("RecordEditControl", () => {
  const milestoneValues = { title: "Final design", summary: null, targetDate: "2026-11-20", ownerLabel: "District" };

  function renderMilestone(props: Partial<Parameters<typeof RecordEditControl>[0]> = {}) {
    return render(
      <RecordEditControl
        projectId={PROJECT_ID}
        recordId="m-1"
        recordType="milestone"
        values={milestoneValues}
        canWrite
        {...props}
      />
    );
  }

  it("opens prefilled and sends only the date that moved", async () => {
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));

    expect(screen.getByLabelText("Title")).toHaveValue("Final design");
    expect(screen.getByLabelText("Owner")).toHaveValue("District");
    fireEvent.change(screen.getByLabelText("Target date"), { target: { value: "2027-01-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(lastRequest()).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/m-1`,
      body: { recordType: "milestone", targetDate: "2027-01-15" },
    });
    // Saved, so the form closes back to the button.
    expect(screen.queryByLabelText("Title")).toBeNull();
  });

  it("sends a cleared date as null and a cleared text field as empty", async () => {
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.change(screen.getByLabelText("Target date"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "milestone", targetDate: null, ownerLabel: "" });
  });

  it("sends nothing when nothing changed", () => {
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Title")).toBeNull();
  });

  it("asks for a title instead of sending an empty one", () => {
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a title.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps what was typed and shows the reason when the save is refused", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "Viewers have read-only access to this workspace" }) });
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Final design, revised" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Viewers have read-only access to this workspace");
    expect(screen.getByLabelText("Title")).toHaveValue("Final design, revised");
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("offers a viewer nothing", () => {
    const { container } = renderMilestone({ canWrite: false });
    expect(container).toBeEmptyDOMElement();
  });

  it("says where the dates come from on a record made from award terms", () => {
    renderMilestone({ awardManaged: true });

    expect(screen.getByText("Title and dates come from the award terms.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the edit control on the project page's five lists", () => {
  const PROJECT = { id: PROJECT_ID, workspace_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Corridor Study", delivery_phase: "design" } as ProjectRow;
  const MILESTONE: MilestoneRow = {
    id: "m-1", title: "Final design", summary: "Ninety percent plans", milestone_type: "schedule", phase_code: "ps_e", status: "scheduled",
    owner_label: "District", assignee_user_id: null, target_date: "2026-11-20", actual_date: null, notes: null,
    handoff_origin_revision_id: null, created_at: "2026-08-01T00:00:00.000Z",
  };
  const MANAGED_MILESTONE: MilestoneRow = { ...MILESTONE, id: "m-2", title: "Obligation deadline", handoff_origin_revision_id: "99999999-9999-4999-8999-999999999999" };
  const SUBMITTAL: SubmittalRow = {
    id: "s-1", title: "Authorization packet", submittal_type: "authorization_packet", status: "draft", agency_label: "State DOT",
    assignee_user_id: null, reference_number: "A-100", due_date: "2026-12-01", submitted_at: null, review_cycle: 1, notes: null,
    handoff_origin_revision_id: null, created_at: "2026-08-01T00:00:00.000Z",
  };
  const DELIVERABLE: DeliverableRow = {
    id: "d-1", title: "Existing conditions memo", summary: null, owner_label: "Consultant", assignee_user_id: null,
    due_date: "2026-12-15", status: "in_progress", created_at: "2026-08-01T00:00:00.000Z",
  };
  const RISK: RiskRow = { id: "r-1", title: "Right of way", description: null, severity: "medium", status: "open", mitigation: null, created_at: "2026-08-01T00:00:00.000Z" };
  const ISSUE: IssueRow = { id: "i-1", title: "Survey late", description: null, severity: "low", status: "open", owner_label: null, assignee_user_id: null, created_at: "2026-08-01T00:00:00.000Z" };

  function renderPage(
    canWrite = true,
    submittals: SubmittalRow[] = [SUBMITTAL],
    timeZone?: string,
    milestones: MilestoneRow[] = [MILESTONE, MANAGED_MILESTONE]
  ) {
    const summary = buildProjectControlsSummary(milestones, submittals, [], null, "2026-10-01T00:00:00.000Z");
    return render(
      <>
        <ProjectDeliveryBoard
          project={PROJECT}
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
          submittals={submittals}
          prioritizedSubmittals={submittals}
          timeZone={timeZone}
          deliverables={[DELIVERABLE]}
          budgetSummaryByDeliverableId={new Map()}
          assigneeRoster={{ ok: true, members: [] }}
          canWrite={canWrite}
        />
        <ProjectRiskAndDecisionLog
          projectId={PROJECT_ID}
          workspaceId={PROJECT.workspace_id}
          canWrite={canWrite}
          risks={[RISK]}
          issues={[ISSUE]}
          decisions={[]}
          meetings={[]}
          assigneeRoster={{ ok: true, members: [] }}
        />
      </>
    );
  }

  async function editAndSave(editName: string, label: string, value: string) {
    fireEvent.click(screen.getByRole("button", { name: editName }));
    const form = screen.getByRole("button", { name: "Save changes" }).closest("form") as HTMLFormElement;
    fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull());
    return lastRequest();
  }

  it("saves a different field on each list, to that row and that record type", async () => {
    renderPage();

    expect(await editAndSave("Edit Final design", "Target date", "2027-01-15")).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/m-1`,
      body: { recordType: "milestone", targetDate: "2027-01-15" },
    });
    expect(await editAndSave("Edit Authorization packet", "Reference number", "A-101")).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/s-1`,
      body: { recordType: "submittal", referenceNumber: "A-101" },
    });
    expect(await editAndSave("Edit Existing conditions memo", "Due date", "2027-02-01")).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/d-1`,
      body: { recordType: "deliverable", dueDate: "2027-02-01" },
    });
    expect(await editAndSave("Edit Right of way", "Mitigation", "Early appraisal")).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/r-1`,
      body: { recordType: "risk", mitigation: "Early appraisal" },
    });
    expect(await editAndSave("Edit Survey late", "Severity", "high")).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/i-1`,
      body: { recordType: "issue", severity: "high" },
    });
  });

  it("offers no edit on the milestone an award's terms own", () => {
    renderPage();

    expect(screen.queryByRole("button", { name: "Edit Obligation deadline" })).toBeNull();
    const row = document.getElementById("project-milestone-m-2") as HTMLElement;
    expect(within(row).getByText("Title and dates come from the award terms.")).toBeInTheDocument();
  });

  it("shows a viewer no edit button on any list", () => {
    renderPage(false);

    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    expect(screen.queryByText("Title and dates come from the award terms.")).toBeNull();
  });

  /**
   * The board never printed when a submittal went out. The stored value is an
   * instant, so the day is read on the workspace's calendar: 03:00 UTC on
   * December 24 is still December 23 in New York and in Honolulu, and already
   * December 24 in UTC.
   */
  it.each([
    ["America/New_York", "Sent Dec 23, 2026"],
    ["Pacific/Honolulu", "Sent Dec 23, 2026"],
    ["UTC", "Sent Dec 24, 2026"],
  ])("prints the day a submittal was sent on the %s calendar", (zone, label) => {
    const sent: SubmittalRow = { ...SUBMITTAL, status: "submitted", submitted_at: "2026-12-24T03:00:00.000Z" };
    renderPage(true, [sent], zone);

    const row = document.getElementById("project-submittal-s-1") as HTMLElement;
    expect(row).toHaveTextContent(label);
  });

  it("says a sent packet has no sent date instead of leaving it out, and says nothing on a draft", () => {
    const undated: SubmittalRow = { ...SUBMITTAL, id: "s-2", title: "Sent long ago", status: "accepted", submitted_at: null };
    renderPage(true, [SUBMITTAL, undated]);

    expect(document.getElementById("project-submittal-s-2")).toHaveTextContent("No sent date");
    expect(document.getElementById("project-submittal-s-1")).not.toHaveTextContent(/sent/i);
  });

  it("says a finished milestone has no completion date, and nothing on an open one", () => {
    const finished: MilestoneRow = { ...MILESTONE, id: "m-3", title: "Kickoff", status: "complete", actual_date: null };
    renderPage(true, [SUBMITTAL], undefined, [MILESTONE, finished]);

    expect(document.getElementById("project-milestone-m-3")).toHaveTextContent("No completion date");
    expect(document.getElementById("project-milestone-m-1")).not.toHaveTextContent("No completion date");
  });

  it("sends a returned packet back out on the row's own next cycle", async () => {
    const returned: SubmittalRow = { ...SUBMITTAL, status: "revise_and_resubmit", review_cycle: 3, submitted_at: "2026-11-01T20:00:00.000Z" };
    renderPage(true, [returned]);

    fireEvent.click(screen.getByRole("button", { name: "Mark resubmitted" }));
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark resubmitted" }));

    // The assignee pickers on the board fetch too, so wait for this row's own request.
    await waitFor(() => expect(lastRequest().url).toBe(`/api/projects/${PROJECT_ID}/records/s-1`));
    expect(lastRequest().body).toEqual({ recordType: "submittal", status: "submitted", submittedOn: "2026-12-20", reviewCycle: 4 });
  });
});
