import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { RecordEditControl } from "@/components/projects/record-edit-control";
import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { ProjectRiskAndDecisionLog } from "@/app/(app)/projects/[projectId]/_components/project-risk-decision-log";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { stubBrowserTimeZone } from "./helpers/browser-time-zone";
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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
    expect(screen.getByLabelText("Title")).toHaveFocus();
    expect(screen.getByLabelText("Title")).toHaveAccessibleDescription("Enter a title.");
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

  // The page refreshes under an open form whenever anything on it is saved. The
  // form used to compare its draft with the refreshed values, so a date someone
  // else had just moved counted as "changed" and was sent back as it used to be.
  it("sends only what was typed when someone else's change arrives while the form is open", async () => {
    const { rerender } = renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));

    rerender(
      <RecordEditControl
        projectId={PROJECT_ID}
        recordId="m-1"
        recordType="milestone"
        values={{ ...milestoneValues, targetDate: "2027-03-01" }}
        canWrite
      />
    );
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Design 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "milestone", title: "Design 2" });
  });

  it("starts from the latest values each time it is opened", () => {
    const { rerender } = renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    rerender(
      <RecordEditControl
        projectId={PROJECT_ID}
        recordId="m-1"
        recordType="milestone"
        values={{ ...milestoneValues, targetDate: "2027-03-01" }}
        canWrite
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    expect(screen.getByLabelText("Target date")).toHaveValue("2027-03-01");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  // "No completion date" and "No sent date" print on the row. These are the
  // fields that answer them, offered only when the row passes a value.
  it("offers no completion date until the row passes one", () => {
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));

    expect(screen.queryByLabelText("Date completed")).toBeNull();
  });

  it("adds a completion date to a finished milestone and clears one with null", async () => {
    const { unmount } = renderMilestone({ values: { ...milestoneValues, actualDate: null } });
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    expect(screen.getByLabelText("Date completed")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Date completed"), { target: { value: "2026-12-18" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "milestone", actualDate: "2026-12-18" });
    unmount();

    renderMilestone({ values: { ...milestoneValues, actualDate: "2026-12-18" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    expect(screen.getByLabelText("Date completed")).toHaveValue("2026-12-18");
    fireEvent.change(screen.getByLabelText("Date completed"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastRequest().body).toEqual({ recordType: "milestone", actualDate: null });
  });

  it("sends a submittal's sent day as a day, and a cleared one as no sent time", async () => {
    const values = { title: "Authorization packet", dueDate: null, agencyLabel: null, referenceNumber: null, submittedOn: "2026-11-03" };
    const seen = "2026-11-03T12:00:00.123456Z";
    const later = "2026-11-03T12:00:00.123457Z";
    const control = (version: string) => <RecordEditControl projectId={PROJECT_ID} recordId="s-1" recordType="submittal" seen={version} values={values} canWrite />;
    const row = render(control(seen));
    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    row.rerender(control(later));
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "2026-11-04" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "submittal", seen, submittedOn: "2026-11-04" });

    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastRequest().body).toEqual({ recordType: "submittal", seen: later, submittedAt: null });
  });

  // The award's terms own the title and the due date, never the day it went out.
  it("offers only the sent date on a sent submittal made from award terms", async () => {
    const values = { title: "Quarterly report", dueDate: "2026-12-01", agencyLabel: null, referenceNumber: null, submittedOn: null };
    const seen = "2026-11-03T12:00:00.123456Z";
    render(<RecordEditControl projectId={PROJECT_ID} recordId="s-9" recordType="submittal" seen={seen} values={values} canWrite awardManaged />);

    expect(screen.getByText("Title and dates come from the award terms.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit date sent Quarterly report" }));
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(screen.queryByLabelText("Due date")).toBeNull();
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "submittal", seen, submittedOn: "2026-11-30" });
  });

  it("moves focus into the form, and back to Edit on Escape, Cancel or save", async () => {
    renderMilestone();
    const edit = () => screen.getByRole("button", { name: "Edit Final design" });

    fireEvent.click(edit());
    expect(screen.getByLabelText("Title")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Thrown away" } });
    fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Escape" });
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(edit()).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(edit());
    expect(screen.getByLabelText("Title")).toHaveValue("Final design");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(edit()).toHaveFocus();

    fireEvent.click(edit());
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Design 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(edit()).toHaveFocus());
  });

  it("keeps the form and its long text on Escape, until the text is back as it was", () => {
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    const summary = screen.getByLabelText("Summary");
    fireEvent.change(summary, { target: { value: "Three paragraphs of context" } });
    fireEvent.keyDown(summary, { key: "Escape" });
    expect(screen.getByLabelText("Summary")).toHaveValue("Three paragraphs of context");

    fireEvent.change(summary, { target: { value: "" } });
    fireEvent.keyDown(summary, { key: "Escape" });
    expect(screen.queryByLabelText("Summary")).toBeNull();
  });

  it("takes no focus when the page first loads", () => {
    renderMilestone();
    expect(document.body).toHaveFocus();
  });

  it("keeps the form open on Escape while the save is on its way", async () => {
    let answer: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderMilestone();
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Design 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Escape" });
    expect(screen.getByLabelText("Title")).toHaveValue("Design 2");
    answer({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());
  });

  it("takes no completion date after today, and does not hold up another change over an old one", () => {
    renderMilestone({ values: { ...milestoneValues, actualDate: "2031-01-01" }, today: "2026-12-24" });
    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    const date = screen.getByLabelText("Date completed") as HTMLInputElement;
    expect(date.checkValidity()).toBe(true);

    fireEvent.change(date, { target: { value: "2026-12-25" } });
    expect(date.checkValidity()).toBe(false);
    fireEvent.change(date, { target: { value: "2026-12-24" } });
    expect(date.checkValidity()).toBe(true);
    // A target date is a plan and may be any day.
    fireEvent.change(screen.getByLabelText("Target date"), { target: { value: "2031-01-01" } });
    expect((screen.getByLabelText("Target date") as HTMLInputElement).checkValidity()).toBe(true);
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
    id: "s-1", updated_at: "2026-12-01T12:00:00.123456Z", title: "Authorization packet", submittal_type: "authorization_packet", status: "draft", agency_label: "State DOT",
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
    milestones: MilestoneRow[] = [MILESTONE, MANAGED_MILESTONE],
    awards?: Array<{ id: string; title: string }>
  ) {
    // No zone here is a workspace that never saved one: the page hands the board UTC, marked as the fallback.
    const calendar: WorkspaceCalendar | undefined = timeZone ? { timeZone, source: "workspace_setting" } : undefined;
    const summary = buildProjectControlsSummary(milestones, submittals, [], null, "2026-10-01T00:00:00.000Z");
    return render(
      <>
        <ProjectDeliveryBoard
          projectInvoices={[]}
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
          calendar={calendar}
          deliverables={[DELIVERABLE]}
          budgetSummaryByDeliverableId={new Map()}
          assigneeRoster={{ ok: true, members: [] }}
          canWrite={canWrite}
          awards={awards}
        />
        <ProjectRiskAndDecisionLog
          projectId={PROJECT_ID}
          workspaceId={PROJECT.workspace_id}
          canWrite={canWrite}
          risks={[RISK]}
          issues={[ISSUE]}
          decisions={[]}
          meetings={[]}
          calendar={calendar ?? { timeZone: "UTC", source: "utc_fallback" }}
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

  describe("the award a submittal went out under", () => {
    const AWARDS = [{ id: "award-a", title: "Safety award" }, { id: "award-b", title: "Trail award" }];
    const named: SubmittalRow = { ...SUBMITTAL, funding_award_id: "award-b", funding_awards: { title: "Trail award" } };
    const openEdit = () => fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    const options = () => within(screen.getByLabelText("Award")).getAllByRole("option").map((option) => option.textContent);

    it("shows the award on the row, and clears it as null", async () => {
      renderPage(true, [named], undefined, [], AWARDS);
      expect(within(document.getElementById("project-submittal-s-1") as HTMLElement).getByText("Award Trail award")).toBeInTheDocument();
      openEdit();
      expect(screen.getByLabelText("Award")).toHaveValue("award-b");
      expect(options()).toEqual(["No award", "Safety award", "Trail award"]);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect((await editAndSave("Edit Authorization packet", "Award", "")).body).toEqual({ recordType: "submittal", fundingAwardId: null });
    });

    it("opens a submittal that names none on No award, even with one award, and saves the choice", async () => {
      renderPage(true, [SUBMITTAL], undefined, [], AWARDS.slice(0, 1));
      expect(document.getElementById("project-submittal-s-1")).not.toHaveTextContent("Safety award");
      openEdit();
      expect(screen.getByLabelText("Award")).toHaveValue("");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect((await editAndSave("Edit Authorization packet", "Award", "award-a")).body).toEqual({ recordType: "submittal", fundingAwardId: "award-a" });
    });

    it("shows no picker on a project with no awards", () => {
      renderPage(true, [SUBMITTAL], undefined, [], []);
      openEdit();
      expect(screen.getByLabelText("Reference number")).toBeInTheDocument();
      expect(screen.queryByLabelText("Award")).toBeNull();
    });

    it("keeps the saved award chosen when the list of awards did not load", () => {
      renderPage(true, [named], undefined, [], []);
      openEdit();
      expect(screen.getByLabelText("Award")).toHaveValue("award-b");
      expect(options()).toEqual(["No award", "Trail award"]);
    });

    it("offers no award change on a submittal the award terms made", () => {
      renderPage(true, [{ ...named, handoff_origin_revision_id: "99999999-9999-4999-8999-999999999999" }], undefined, [], AWARDS);
      expect(screen.getByText("Award Trail award")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit Authorization packet" })).toBeNull();
    });
  });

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

  /**
   * 6 p.m. on December 24 in Los Angeles is already December 25 in UTC. A
   * workspace that has saved no zone runs on UTC, and the board used to prefill
   * "today" from it: the planner who accepted the prefill recorded tomorrow.
   */
  function onAPacificEvening() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
    stubBrowserTimeZone("America/Los_Angeles");
  }
  const IN_REVIEW: SubmittalRow = { ...SUBMITTAL, status: "internal_review" };
  const OBLIGATION: MilestoneRow = { ...MILESTONE, id: "m-4", title: "Obligate funds", milestone_type: "obligation", status: "in_progress" };

  it("prefills the planner's own day, not tomorrow, when the workspace has saved no time zone", () => {
    onAPacificEvening();
    renderPage(true, [IN_REVIEW], undefined, [MILESTONE]);

    fireEvent.click(screen.getByRole("button", { name: "Mark submitted" }));
    expect(screen.getByLabelText("Date sent")).toHaveValue("2026-12-24");

    const milestone = document.getElementById("project-milestone-m-1") as HTMLElement;
    fireEvent.change(within(milestone).getByLabelText("Set milestone status"), { target: { value: "complete" } });
    expect(within(milestone).getByLabelText("Date completed (optional)")).toHaveValue("2026-12-24");
  });

  it("prefills the workspace's day when it has saved a time zone", () => {
    onAPacificEvening();
    renderPage(true, [IN_REVIEW], "Asia/Tokyo", [MILESTONE]);

    fireEvent.click(screen.getByRole("button", { name: "Mark submitted" }));
    expect(screen.getByLabelText("Date sent")).toHaveValue("2026-12-25");
  });

  it.each([
    ["Asia/Tokyo", "2026-12-25"],
    [undefined, "2026-12-24"],
  ] as const)("completes an obligation milestone with the prefilled date (workspace zone: %s)", async (zone, day) => {
    onAPacificEvening();
    renderPage(true, [SUBMITTAL], zone, [OBLIGATION]);

    const row = document.getElementById("project-milestone-m-4") as HTMLElement;
    fireEvent.change(within(row).getByLabelText("Set milestone status"), { target: { value: "complete" } });
    expect(within(row).getByLabelText("Date obligated")).toHaveValue(day);
    fireEvent.click(within(row).getByRole("button", { name: "Save date and complete" }));

    await waitFor(() => expect(lastRequest().url).toBe(`/api/projects/${PROJECT_ID}/records/m-4`));
    expect(lastRequest().body).toEqual({ recordType: "milestone", status: "complete", actualDate: day });
  });

  // 03:00 UTC on December 24 is December 23 in New York. Set back to Submitted,
  // the packet shows that day and keeps the time it was stored with.
  it("keeps a packet's recorded sent date when it is set back to submitted", async () => {
    const accepted: SubmittalRow = { ...SUBMITTAL, status: "accepted", submitted_at: "2026-12-24T03:00:00.000Z" };
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ steps: [], seen: accepted.updated_at, userId: "member" }) });
    renderPage(true, [accepted], "America/New_York");

    const row = document.getElementById("project-submittal-s-1") as HTMLElement;
    fireEvent.change(within(row).getByLabelText("Set submittal status"), { target: { value: "submitted" } });
    expect(await within(row).findByLabelText("Date sent")).toHaveValue("2026-12-23");
    fireEvent.click(within(row).getByRole("button", { name: "Mark submitted" }));

    await waitFor(() => expect(lastRequest().url).toBe(`/api/projects/${PROJECT_ID}/records/s-1`));
    expect(lastRequest().body).toEqual({ recordType: "submittal", seen: accepted.updated_at, status: "submitted" });
  });

  it("lets a sent packet's date be corrected from its Edit form, on the workspace's calendar", async () => {
    const sent: SubmittalRow = { ...SUBMITTAL, status: "submitted", submitted_at: "2026-12-24T03:00:00.000Z" };
    renderPage(true, [sent], "America/New_York");

    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    const form = screen.getByRole("button", { name: "Save changes" }).closest("form") as HTMLFormElement;
    expect(within(form).getByLabelText("Date sent")).toHaveValue("2026-12-23");
    fireEvent.change(within(form).getByLabelText("Date sent"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(lastRequest().url).toBe(`/api/projects/${PROJECT_ID}/records/s-1`));
    expect(lastRequest().body).toEqual({ recordType: "submittal", seen: sent.updated_at, submittedOn: "2026-12-22" });
  });

  it("offers a date field only to the rows that have got that far", () => {
    const finished: MilestoneRow = { ...MILESTONE, id: "m-3", title: "Kickoff", status: "complete", actual_date: null };
    // An obligation milestone's date also fills the award's, so it is not edited here.
    const obligated: MilestoneRow = { ...OBLIGATION, status: "complete", actual_date: "2026-12-01" };
    renderPage(true, [SUBMITTAL], undefined, [MILESTONE, finished, obligated]);

    fireEvent.click(screen.getByRole("button", { name: "Edit Final design" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Kickoff" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Obligate funds" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));

    const dateFields = (id: string, label: string) => within(document.getElementById(id) as HTMLElement).queryAllByLabelText(label);
    expect(dateFields("project-milestone-m-1", "Date completed")).toHaveLength(0);
    expect(dateFields("project-milestone-m-3", "Date completed")).toHaveLength(1);
    expect(dateFields("project-milestone-m-4", "Date completed")).toHaveLength(0);
    // A draft has not gone out.
    expect(dateFields("project-submittal-s-1", "Date sent")).toHaveLength(0);
  });

  it("asks a returned packet for the day to resubmit by, and names the date already saved", async () => {
    // Sent a month early, so its due date was met and is not a day to resubmit by.
    renderPage(true, [{ ...SUBMITTAL, status: "revise_and_resubmit", submitted_at: "2026-11-01T20:00:00.000Z" }]);
    const row = within(document.getElementById("project-submittal-s-1")!);
    expect(row.getByText(/^Due date Dec 1, 2026/)).toBeVisible();
    expect(row.queryByText(/overdue/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    expect(row.queryByLabelText("Due date")).toBeNull();
    expect(row.getByLabelText("Resubmit by")).toHaveValue("");
    expect(row.getByLabelText("Resubmit by")).toHaveAccessibleDescription("Saved date: Dec 1, 2026. Leave blank to keep it. No reminder is sent for this date.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // The date is sent only when one is entered.
    expect((await editAndSave("Edit Authorization packet", "Reference number", "A-7")).body).toEqual({ recordType: "submittal", referenceNumber: "A-7" });
    expect((await editAndSave("Edit Authorization packet", "Resubmit by", "2027-01-05")).body).toEqual({ recordType: "submittal", dueDate: "2027-01-05" });
    // A date typed and then cleared is no change, as the note says.
    fetchMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    fireEvent.change(row.getByLabelText("Resubmit by"), { target: { value: "2027-02-01" } });
    fireEvent.change(row.getByLabelText("Resubmit by"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByLabelText("Resubmit by")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says a resubmit day gets no reminder when no due date came before it", () => {
    renderPage(true, [{ ...SUBMITTAL, status: "revise_and_resubmit", due_date: null }]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Authorization packet" }));
    expect(screen.getByLabelText("Resubmit by")).toHaveAccessibleDescription("No reminder is sent for this date.");
  });

  it("sends a returned packet back out on the row's own next cycle", async () => {
    const returned: SubmittalRow = { ...SUBMITTAL, status: "revise_and_resubmit", review_cycle: 3, submitted_at: "2026-11-01T20:00:00.000Z" };
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ steps: [], seen: returned.updated_at, userId: "member" }) });
    renderPage(true, [returned]);
    const row = within(document.getElementById("project-submittal-s-1")!);
    // The badge and the status picker give this status one name.
    expect(row.getAllByText("Returned for revision")).toHaveLength(2);
    expect(row.queryByText("Revise and resubmit")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mark resubmitted" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark resubmitted" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark resubmitted" }));

    // The assignee pickers on the board fetch too, so wait for this row's own request.
    await waitFor(() => expect(lastRequest().url).toBe(`/api/projects/${PROJECT_ID}/records/s-1/steps`));
    expect(lastRequest().body).toMatchObject({
      seen: returned.updated_at, entry: { kind: "sent", day: "2026-12-20", agency: "State DOT", reference: "A-100" },
    });
  });
});
