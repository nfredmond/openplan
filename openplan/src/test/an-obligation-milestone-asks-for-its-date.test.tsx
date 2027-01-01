import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { buildProjectTimelineItems } from "@/app/(app)/projects/[projectId]/_components/_timeline";
import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { loadProjectScheduleLanes } from "@/app/(app)/projects/[projectId]/_components/_record-lanes";
import { RecordStatusAdvanceButton } from "@/components/projects/record-status-advance-button";
import { stubBrowserTimeZone } from "./helpers/browser-time-zone";

/** 6 p.m. on December 24 in Los Angeles, where the planner sits. Already December 25 in UTC and in Tokyo. */
function onAPacificEvening() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
  stubBrowserTimeZone("America/Los_Angeles");
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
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

  // Any other milestone used to complete with no date at all, so nobody could
  // later say when it was met. It now offers the date, prefilled and optional.
  it("offers any other milestone a completion date, prefilled with today", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Date obligated")).toBeNull();
    expect(screen.getByLabelText("Date completed (optional)")).toHaveValue("2026-12-24");

    fireEvent.change(screen.getByLabelText("Date completed (optional)"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ recordType: "milestone", status: "complete", actualDate: "2026-12-20" });
  });

  it("takes no completion date after today", () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    const date = screen.getByLabelText("Date completed (optional)") as HTMLInputElement;
    fireEvent.change(date, { target: { value: "2031-01-01" } });
    expect(date.checkValidity()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("moves focus to the date, and back to the button that asked when it is cancelled", () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(screen.getByLabelText("Date completed (optional)")).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText("Date completed (optional)"), { key: "Escape" });
    expect(screen.queryByLabelText("Date completed (optional)")).toBeNull();
    expect(screen.getByRole("button", { name: "Mark complete" })).toHaveFocus();

    // Asked from the status list, it goes back to the list.
    fireEvent.change(screen.getByLabelText("Set milestone status"), { target: { value: "complete" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Set milestone status")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves focus on the status list after a save, since the button is about to change", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    await waitFor(() => expect(screen.getByLabelText("Set milestone status")).toHaveFocus());
  });

  it("completes without a date when the date is cleared", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    fireEvent.change(screen.getByLabelText("Date completed (optional)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ recordType: "milestone", status: "complete" });
  });

  // The prompt refused its own prefill: the prefill was the workspace's day and
  // the latest date allowed was the browser's, so a workspace a day ahead of
  // the planner could not complete an obligation milestone at all.
  it("accepts its own prefilled date when the workspace's day is ahead of the browser's", async () => {
    onAPacificEvening();
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" completeNeedsDate today="2026-12-25" />);

    fireEvent.change(screen.getByLabelText("Set milestone status"), { target: { value: "complete" } });
    const date = screen.getByLabelText("Date obligated") as HTMLInputElement;
    expect(date).toHaveValue("2026-12-25");
    expect(date.max).toBe("2026-12-25");
    expect(date.checkValidity()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save date and complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ recordType: "milestone", status: "complete", actualDate: "2026-12-25" });
  });

  it("uses the browser's day, for the prefill and the latest date, when no workspace day is given", () => {
    onAPacificEvening();
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" completeNeedsDate />);

    fireEvent.change(screen.getByLabelText("Set milestone status"), { target: { value: "complete" } });
    const date = screen.getByLabelText("Date obligated") as HTMLInputElement;
    expect(date).toHaveValue("2026-12-24");
    expect(date.max).toBe("2026-12-24");
  });

  it("does not ask again when the milestone already carries its date", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="m" recordType="milestone" currentStatus="in_progress" completionDateRecorded />);

    fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ recordType: "milestone", status: "complete" });
  });
});

describe("the submittal status control", () => {
  const seen = "2026-12-23T17:23:01.123456+00:00";
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ userId: "me", seen, steps: [] }) });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const body = () => JSON.parse(fetchMock.mock.calls.at(-1)![1].body);
  const save = async (name: string) => {
    const button = screen.getByRole("button", { name });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/projects/p/records/s/steps");
    expect(body()).toMatchObject({ seen, requestId: expect.any(String) });
    return body().entry;
  };

  it("asks when it was sent, prefilled with today, and sends that day", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="internal_review" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark submitted" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Date sent")).toHaveValue("2026-12-24");

    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "2026-12-23" } });
    expect(await save("Mark submitted")).toMatchObject({ kind: "sent", day: "2026-12-23" });
  });

  it("leaves the next review round to the locked submittal", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="revise_and_resubmit" today="2026-12-24" />);
    fireEvent.click(screen.getByRole("button", { name: "Mark resubmitted" }));
    expect(await save("Mark resubmitted")).toEqual({ kind: "sent", day: "2026-12-24", agency: "", reference: "" });
  });

  // A packet marked accepted by mistake is set back to Submitted. That used to
  // replace the day it really went out with today.
  it("shows the recorded sent day on a move back to submitted and leaves it alone", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="accepted" sentOn="2026-11-03" today="2026-12-24" />);

    fireEvent.change(screen.getByLabelText("Set submittal status"), { target: { value: "submitted" } });
    // No acceptance is on record, so there is none to withdraw.
    expect(await screen.findByLabelText("Date sent")).toHaveValue("2026-11-03");
    fireEvent.click(screen.getByRole("button", { name: "Mark submitted" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(body()).toEqual({ recordType: "submittal", seen, status: "submitted" });
  });

  it("sends a corrected sent day on a move back to submitted", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="accepted" sentOn="2026-11-03" today="2026-12-24" />);

    fireEvent.change(screen.getByLabelText("Set submittal status"), { target: { value: "submitted" } });
    fireEvent.change(await screen.findByLabelText("Date sent"), { target: { value: "2026-11-04" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark submitted" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(body()).toEqual({ recordType: "submittal", seen, status: "submitted", submittedOn: "2026-11-04" });
  });

  // Sending a returned packet again is a new sending: today, not the first day it went out.
  it("starts a resubmission from today even when an earlier sent day is on record", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="revise_and_resubmit" sentOn="2026-11-03" today="2026-12-24" />);

    fireEvent.click(screen.getByRole("button", { name: "Mark resubmitted" }));
    expect(screen.getByLabelText("Date sent")).toHaveValue("2026-12-24");
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "2026-11-03" } });
    expect(await save("Mark resubmitted")).toMatchObject({ kind: "sent", day: "2026-11-03" });
  });

  it("records a return with its reason", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="submitted" today="2026-12-24" />);

    const menu = screen.getByLabelText<HTMLSelectElement>("Set submittal status");
    const words = [...menu.options].find((option) => option.value === "revise_and_resubmit")!.text;
    fireEvent.change(menu, { target: { value: "revise_and_resubmit" } });

    fireEvent.change(screen.getByLabelText("Reason for return"), { target: { value: "Missing map" } });
    expect(await save("Save return")).toMatchObject({ kind: "returned", returnReason: "Missing map" });
    expect(words).toBe("Returned for revision");
  });

  it("will not send a submission with no date", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="internal_review" today="2026-12-24" />);

    fireEvent.change(screen.getByLabelText("Set submittal status"), { target: { value: "submitted" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark submitted" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Date sent"), { target: { value: "" } });
    fireEvent.submit(screen.getByLabelText("Date sent").closest("form") as HTMLFormElement);

    expect(screen.getByRole("alert")).toHaveTextContent("Enter the date it was sent.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("moves to internal review without asking for anything", async () => {
    render(<RecordStatusAdvanceButton projectId="p" recordId="s" recordType="submittal" seen={seen} currentStatus="draft" />);

    fireEvent.click(screen.getByRole("button", { name: "Move to internal review" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(body()).toEqual({ recordType: "submittal", seen, status: "internal_review" });
  });
});

describe("the obligation milestone on the Delivery tab once its award is obligated", () => {
  async function renderBoard(obligatedOn: string | null, milestone: Record<string, unknown> = {}, canWrite = true) {
    const db = buildDb();
    Object.assign(db.funding_awards.find((row) => row.id === AWARD_MIRRORED)!, { obligated_on: obligatedOn, title: "Bridge award (state)" });
    db.project_milestones = db.project_milestones
      .filter((row) => row.id === "m-obligation")
      .map((row) => ({ ...row, status: "scheduled", actual_date: null, phase_code: "programming", handoff_origin_revision_id: null, ...milestone }));
    db.current_award_handoff_records = [{ milestone_id: "m-obligation", submittal_id: null }];
    const { milestones } = await loadProjectScheduleLanes(createFakeSupabase(db).client as never, P1, new ReadFailureLog());
    expect(milestones).toHaveLength(1);
    const summary = buildProjectControlsSummary(milestones, [], [], null, NOW);
    render(
      <ProjectDeliveryBoard
        project={{ id: P1, workspace_id: WS_A, name: "Corridor", delivery_phase: "delivery" } as never}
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
    return milestones;
  }

  it("keeps a custom milestone title beside the current award name on Delivery and Record", async () => {
    const milestones = await renderBoard(null, { title: "File the signed agreement", summary: "Send to finance" });
    expect(screen.getByRole("heading", { name: "File the signed agreement" })).toBeInTheDocument();
    expect(screen.getByText("Award Bridge award (state)")).toBeInTheDocument();
    const [entry] = buildProjectTimelineItems({ milestones, submittals: [], projectInvoices: [], deliverables: [], risks: [],
      issues: [], decisions: [], meetings: [], recentRuns: [], citedModelRuns: [], citedCountyRuns: [], recentGateDecisions: [] });
    expect(entry).toMatchObject({ title: "File the signed agreement", description: "Send to finance · Award Bridge award (state)" });
  });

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
