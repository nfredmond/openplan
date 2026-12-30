import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { ProjectRiskAndDecisionLog } from "@/app/(app)/projects/[projectId]/_components/project-risk-decision-log";
import type { DecisionRow, MeetingRow } from "@/app/(app)/projects/[projectId]/_components/_types";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/** The Record tab: a proposed decision can be decided, and a meeting can be corrected. */

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PROPOSED: DecisionRow = {
  id: "d-1", title: "Preferred alternative", rationale: "Lowest cost", status: "proposed", impact_summary: null, decided_at: null,
  created_at: "2026-12-01T00:00:00.000Z",
};
// 3 a.m. UTC on December 11 is the evening of December 10 in Los Angeles.
const APPROVED: DecisionRow = { ...PROPOSED, id: "d-2", title: "Study area", status: "approved", decided_at: "2026-12-11T03:00:00+00:00" };
const MEETING: MeetingRow = {
  id: "t-1", title: "Design sync", notes: "Short", meeting_at: "2026-12-10T22:00:00+00:00", attendees_summary: null,
  created_at: "2026-12-10T00:00:00.000Z",
};
const PACIFIC: WorkspaceCalendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" };

const fetchMock = vi.fn();

function renderLog({ canWrite = true, calendar = PACIFIC, meeting = MEETING }: { meeting?: MeetingRow; canWrite?: boolean; calendar?: WorkspaceCalendar | null } = {}) {
  render(
    <ProjectRiskAndDecisionLog
      projectId={PROJECT_ID}
      workspaceId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
      canWrite={canWrite}
      risks={[]}
      issues={[]}
      decisions={[PROPOSED, APPROVED]}
      meetings={[meeting]}
      calendar={calendar}
      assigneeRoster={{ ok: true, members: [] }}
    />
  );
}

function lastRequest() {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
  return { url, body: JSON.parse(init.body) as Record<string, unknown> };
}

beforeEach(() => {
  refreshMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("a proposed decision", () => {
  it("offers an outcome only while it is proposed", () => {
    renderLog();
    expect(screen.getAllByRole("button", { name: /^Add outcome/ }).map((button) => button.getAttribute("aria-label"))).toEqual([
      "Add outcome for Preferred alternative",
    ]);
  });

  it("asks for an outcome and a date, then sends them without the wording nobody edited", async () => {
    renderLog();
    fireEvent.click(screen.getByRole("button", { name: "Add outcome for Preferred alternative" }));
    const form = screen.getByRole("form", { name: "Outcome of Preferred alternative" });
    const save = () => fireEvent.click(within(form).getByRole("button", { name: "Save outcome" }));

    save();
    expect(within(form).getByRole("alert")).toHaveTextContent("Choose approved or rejected.");
    fireEvent.change(within(form).getByLabelText("Outcome"), { target: { value: "approved" } });
    save();
    expect(within(form).getByRole("alert")).toHaveTextContent("Enter the date it was decided.");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText("Date decided"), { target: { value: "2026-12-10" } });
    expect(within(form).getByLabelText("Reason")).toHaveValue("Lowest cost");
    save();

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(lastRequest()).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/d-1`,
      body: { recordType: "decision", status: "approved", decidedOn: "2026-12-10" },
    });
  });

  it("keeps what was typed and shows the reason when the save is refused", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "This decision already has an outcome." }) });
    renderLog();
    fireEvent.click(screen.getByRole("button", { name: /^Add outcome/ }));
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "rejected" } });
    fireEvent.change(screen.getByLabelText("Date decided"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Cost doubled" } });
    fireEvent.click(screen.getByRole("button", { name: "Save outcome" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This decision already has an outcome.");
    expect(lastRequest().body).toEqual({ recordType: "decision", status: "rejected", decidedOn: "2026-12-10", rationale: "Cost doubled" });
    expect(screen.getByLabelText("Reason")).toHaveValue("Cost doubled");
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("moves focus into the form, and Escape closes it only while no reason or effect was typed", () => {
    renderLog();
    const open = () => screen.getByRole("button", { name: /^Add outcome/ });
    fireEvent.click(open());
    expect(screen.getByLabelText("Outcome")).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText("Outcome"), { key: "Escape" });
    expect(open()).toHaveFocus();

    fireEvent.click(open());
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Cost doubled" } });
    fireEvent.keyDown(screen.getByLabelText("Reason"), { key: "Escape" });
    expect(screen.getByLabelText("Reason")).toHaveValue("Cost doubled");
  });

  it("prints the day a decision was made on the workspace's calendar", () => {
    renderLog();
    expect(screen.getByText("Dec 10, 2026")).toBeInTheDocument();
  });
});

describe("a saved meeting", () => {
  it("edits a date alone without supplying a midnight time", async () => {
    renderLog({ meeting: { ...MEETING, meeting_at: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit Design sync" }));
    expect(screen.getByLabelText("Date only")).toBeChecked();
    const field = screen.getByLabelText("Meeting date");
    expect(field).toHaveValue("2026-12-02");
    fireEvent.change(field, { target: { value: "2026-12-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "meeting", meetingAt: "2026-12-03" });
  });

  it("opens on the workspace's clock and sends a changed time as that instant", async () => {
    renderLog();
    fireEvent.click(screen.getByRole("button", { name: "Edit Design sync" }));
    // 22:00 UTC is 2 p.m. in Los Angeles in December.
    const time = screen.getByLabelText("Date and time (America/Los_Angeles)");
    expect(time).toHaveValue("2026-12-10T14:00");
    fireEvent.change(time, { target: { value: "2026-12-10T15:30" } });
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Short, then longer" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(lastRequest()).toEqual({
      url: `/api/projects/${PROJECT_ID}/records/t-1`,
      body: { recordType: "meeting", meetingAt: "2026-12-10T23:30:00.000Z", notes: "Short, then longer" },
    });
  });

  it("leaves the time out when only the notes changed, and says when the zone is a stand-in", async () => {
    renderLog({ calendar: { timeZone: "UTC", source: "utc_fallback" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit Design sync" }));
    expect(screen.getByLabelText("Date and time (UTC, no workspace time zone set)")).toHaveValue("2026-12-10T22:00");
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Corrected" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "meeting", notes: "Corrected" });
  });

  it("types on UTC and says the calendar is unavailable when it could not be read", async () => {
    renderLog({ calendar: null });
    fireEvent.click(screen.getByRole("button", { name: "Edit Design sync" }));
    const time = screen.getByLabelText("Date and time (UTC, workspace calendar unavailable)");
    expect(time).toHaveValue("2026-12-10T22:00");
    fireEvent.change(time, { target: { value: "2026-12-10T23:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastRequest().body).toEqual({ recordType: "meeting", meetingAt: "2026-12-10T23:30:00.000Z" });
  });
});

it("offers a viewer neither control", () => {
  renderLog({ canWrite: false });
  expect(screen.queryByRole("button", { name: /^(Add outcome|Edit)/ })).toBeNull();
});
