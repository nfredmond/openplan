import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

import { ProjectRecordComposer } from "@/components/projects/project-record-composer";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CALENDAR = { timeZone: "America/Los_Angeles", source: "workspace_setting" } as const;

/**
 * The seven always-open forms became seven buttons, each opening a guided flow.
 * Getting to the money fields now means doing what a planner does: press "Add a
 * deliverable", name it, and walk to the second step. Deliberately not a
 * shortcut past the flow — the whole point of these assertions is that a real
 * planner's answers reach the request.
 */
function openDeliverableFlow(title = "Draft board-ready safety memo") {
  fireEvent.click(screen.getByTestId("project-record-open-deliverable"));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: title } });
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
}

/**
 * The composer now makes TWO kinds of request: the record POST, and the
 * assignee picker's roster GET (one per mounted tab). So every assertion below
 * selects the record call by URL rather than by call index — `calls[0]` would
 * have silently become the roster read, and the payload assertions would then
 * be about a request the test never meant to make.
 */
function recordCalls(fetchMock: ReturnType<typeof vi.fn>): Array<[string, RequestInit]> {
  return (fetchMock.mock.calls as Array<[string, RequestInit]>).filter(([url]) =>
    url.endsWith("/records")
  );
}

describe("ProjectRecordComposer — deliverable budget fields", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    refreshMock.mockReset();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("/api/workspaces/roster")) {
        return {
          ok: true,
          json: async () => ({ members: [{ userId: "user-2", email: "priya@example.gov", role: "member" }] }),
        };
      }
      return { ok: true, json: async () => ({ recordType: "deliverable", record: {} }) };
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("sends budgetAmount and percentComplete when entered", async () => {
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
    openDeliverableFlow();

    fireEvent.change(screen.getByLabelText("Budget"), { target: { value: "$25,000" } });
    fireEvent.change(screen.getByLabelText("Percent complete"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the deliverable" }));

    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));

    const [url, init] = recordCalls(fetchMock)[0];
    expect(url).toBe(`/api/projects/${PROJECT_ID}/records`);
    const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(payload).toMatchObject({
      recordType: "deliverable",
      title: "Draft board-ready safety memo",
      budgetAmount: 25000,
      percentComplete: 40,
    });

    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  });

  /**
   * THE PICKER HAS TO BE ON THE FORM, AND ITS CHOICE HAS TO REACH THE REQUEST.
   *
   * This repository's signature defect is a capability that is complete,
   * tested and unreachable — a write path with no control wired to it. The
   * route tests prove the API accepts an assignee; only this proves a planner
   * can send one.
   */
  it("offers the roster on the deliverable form and sends the chosen teammate", async () => {
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
    // A second flow with its own picker, opened first, so the assertion below
    // is over MORE THAN ONE roster call — one form pointing at the wrong
    // workspace is the bug, and a single call cannot show it.
    fireEvent.click(screen.getByTestId("project-record-open-milestone"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "A milestone" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    await waitFor(() => expect(screen.getByLabelText("Assign it to someone")).toBeInTheDocument());
    // Abandoning it asks first, because there is typed work in it.
    fireEvent.click(screen.getByRole("button", { name: /Close without saving/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Throw it away/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    openDeliverableFlow();

    // EVERY picker asks for THIS project's workspace, not a current-workspace
    // guess: a member of two workspaces would otherwise be offered the wrong
    // team. Asserted over ALL roster calls rather than "at least one", because
    // one form pointing elsewhere is exactly the bug — a `some()` here passed a
    // mutation that broke a single form. A picker only mounts while its flow is
    // open now, so the milestone flow is opened as well to get a second one.
    const rosterCalls = () =>
      (fetchMock.mock.calls as Array<[string, RequestInit?]>).filter(([url]) =>
        String(url).startsWith("/api/workspaces/roster")
      );
    await waitFor(() => expect(rosterCalls().length).toBeGreaterThan(1));
    for (const [url] of rosterCalls()) {
      expect(String(url)).toBe(`/api/workspaces/roster?workspaceId=${WORKSPACE_ID}`);
    }

    const picker = await screen.findByLabelText("Assign it to someone");
    await waitFor(() => expect(within(picker).queryByText(/priya@example.gov/)).not.toBeNull());

    // The free-text owner lane stays usable at the same time — they are not
    // alternatives, and a planner may well need both.
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "Consultant" } });
    fireEvent.change(picker, { target: { value: "user-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the deliverable" }));

    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));

    const payload = JSON.parse(String(recordCalls(fetchMock)[0][1].body)) as Record<string, unknown>;
    expect(payload).toMatchObject({
      recordType: "deliverable",
      ownerLabel: "Consultant",
      assigneeUserId: "user-2",
    });
  });

  it("labels the teammate menu on screen, mentions an owner only where the form asks for one, and calls the round one thing", async () => {
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
    fireEvent.click(screen.getByTestId("project-record-open-submittal"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Plan set" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    const picker = await screen.findByLabelText("Assign it to someone");
    // The words are on the page, tied to the menu, not only read aloud.
    expect(screen.getByText("Assign it to someone")).toHaveAttribute("for", picker.id);
    expect(screen.queryByLabelText("Owner")).toBeNull();
    expect(document.body.textContent).not.toMatch(/owner name above|review cycle/i);
    expect(screen.getByLabelText("Review round")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Close without saving/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Throw it away/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    openDeliverableFlow();
    expect(screen.getByLabelText("Owner")).toBeInTheDocument();
    expect(await screen.findByText(/separate from the owner name above/)).toBeInTheDocument();
  });

  it("sends no assignee at all when the planner picked nobody", async () => {
    // Without this the test above would pass on a composer that always sent a
    // value, and "Unassigned" would be unreachable.
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
    openDeliverableFlow();

    fireEvent.click(screen.getByRole("button", { name: "Add the deliverable" }));

    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));

    const payload = JSON.parse(String(recordCalls(fetchMock)[0][1].body)) as Record<string, unknown>;
    expect("assigneeUserId" in payload).toBe(false);
  });

  it("sends the calendar date unchanged when the planner has no meeting time", async () => {
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
    fireEvent.click(screen.getByTestId("project-record-open-meeting"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Design review" } });
    fireEvent.click(screen.getByLabelText("Date only"));
    fireEvent.change(screen.getByLabelText("Meeting date"), { target: { value: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add the meeting" }));
    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(recordCalls(fetchMock)[0][1].body)).meetingAt).toBe("2026-12-02");
  });

  // A browser accepts a five-digit year. The meeting was then saved with no time.
  it("refuses a meeting time it cannot read and keeps what was typed", async () => {
    render(
      <ProjectRecordComposer
        projectId={PROJECT_ID}
        workspaceId={WORKSPACE_ID}
        calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
      />
    );
    fireEvent.click(screen.getByTestId("project-record-open-meeting"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Design review" } });
    fireEvent.change(screen.getByLabelText("Meeting date and time (America/Chicago)"), {
      target: { value: "20277-12-10T08:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add the meeting" }));

    expect(await screen.findByText("Enter a date and time for the meeting.")).toBeInTheDocument();
    expect(recordCalls(fetchMock)).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Add the meeting" })).toBeInTheDocument();
  });

  // The times were read on the browser's clock, while the lists and the edit
  // form show the workspace's.
  it("reads a meeting time on the workspace's clock and names it beside the field", async () => {
    render(
      <ProjectRecordComposer
        projectId={PROJECT_ID}
        workspaceId={WORKSPACE_ID}
        calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
      />
    );
    fireEvent.click(screen.getByTestId("project-record-open-meeting"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Design review" } });
    fireEvent.change(screen.getByLabelText("Meeting date and time (America/Chicago)"), {
      target: { value: "2026-12-10T08:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add the meeting" }));

    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));
    const payload = JSON.parse(String(recordCalls(fetchMock)[0][1].body)) as Record<string, unknown>;
    expect(payload.meetingAt).toBe("2026-12-10T14:00:00.000Z");
  });

  it("omits the fields entirely when left blank — never sends 0", async () => {
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
    openDeliverableFlow();

    fireEvent.click(screen.getByRole("button", { name: "Add the deliverable" }));

    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));

    const [, init] = recordCalls(fetchMock)[0];
    const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect("budgetAmount" in payload).toBe(false);
    expect("percentComplete" in payload).toBe(false);
  });
});

describe("ProjectRecordComposer — dates of things that have happened", () => {
  // 6 p.m. on December 24 in Los Angeles, already December 25 in UTC.
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-25T02:00:00Z"), toFake: ["Date"] });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ members: [] }) })));
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} />);
  });
  afterEach(() => { vi.useRealTimers(); });

  function openDates(type: string, answers: Record<string, string>) {
    fireEvent.click(screen.getByTestId(`project-record-open-${type}`));
    for (const [label, value] of Object.entries(answers)) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
  }

  it("stops a completion date at today in the workspace, and leaves the target date open", () => {
    openDates("milestone", { Name: "Open to traffic" });
    expect(screen.getByLabelText("Actual date")).toHaveAttribute("max", "2026-12-24");
    expect(screen.getByLabelText("Target date")).not.toHaveAttribute("max");
  });

  it("stops a submission date at the end of today", () => {
    openDates("submittal", { Name: "Packet" });
    expect(screen.getByLabelText("Submission date (America/Los_Angeles)")).toHaveAttribute("max", "2026-12-24T23:59");
  });

  it("stops a decision date at today only once the decision has an outcome", () => {
    openDates("decision", { "Decision title": "Build the north side", Rationale: "More students walk there." });
    expect(screen.getByLabelText("Decision date (America/Los_Angeles)")).not.toHaveAttribute("max");
    fireEvent.change(screen.getByLabelText("Decision status"), { target: { value: "approved" } });
    expect(screen.getByLabelText("Decision date (America/Los_Angeles)")).toHaveAttribute("max", "2026-12-24T23:59");
  });
});

describe("the award a new submittal goes out under", () => {
  const SAFETY = { id: "award-a", title: "Safety award" };
  const TRAIL = { id: "award-b", title: "Trail award" };

  async function submitWith(awards: Array<{ id: string; title: string }>, choose?: string) {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ members: [] }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={CALENDAR} awards={awards} />);
    fireEvent.click(screen.getByTestId("project-record-open-submittal"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Quarterly report" } });
    const picker = screen.queryByLabelText("Award") as HTMLSelectElement | null;
    const shown = picker && { value: picker.value, options: [...picker.options].map((option) => option.text) };
    if (choose !== undefined) fireEvent.change(picker!, { target: { value: choose } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add the submittal" }));
    await waitFor(() => expect(recordCalls(fetchMock)).toHaveLength(1));
    return { shown, body: JSON.parse(String(recordCalls(fetchMock)[0][1].body)) as Record<string, unknown> };
  }

  it("chooses none for the planner when there are several, and sends the one they pick", async () => {
    const { shown, body } = await submitWith([SAFETY, TRAIL], "award-b");
    expect(shown).toEqual({ value: "", options: ["No award", "Safety award", "Trail award"] });
    expect(body.fundingAwardId).toBe("award-b");
  });

  it("starts on the only award, and still takes No award", async () => {
    const { shown, body } = await submitWith([SAFETY], "");
    expect(shown).toEqual({ value: "award-a", options: ["No award", "Safety award"] });
    expect(body).not.toHaveProperty("fundingAwardId");
  });

  it("asks nothing about awards on a project with none", async () => {
    const { shown, body } = await submitWith([]);
    expect(shown).toBeNull();
    expect(body).not.toHaveProperty("fundingAwardId");
  });
});

it("stops a time at the end of the UTC day when that is the clock it is typed on", () => {
  // December 24 at 6 p.m. in Los Angeles. The field says UTC, where it is already December 25.
  vi.useFakeTimers({ now: new Date("2026-12-25T02:00:00Z"), toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ members: [] }) })));
  render(<ProjectRecordComposer projectId={PROJECT_ID} workspaceId={WORKSPACE_ID} calendar={null} />);
  fireEvent.click(screen.getByTestId("project-record-open-submittal"));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Packet" } });
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
  expect(screen.getByLabelText("Submission date (UTC, workspace calendar unavailable)")).toHaveAttribute("max", "2026-12-25T23:59");
  vi.useRealTimers();
});
