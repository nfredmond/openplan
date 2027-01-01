import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, Suspense } from "react";
import SchedulePrintPage from "@/app/(app)/programs/[programId]/schedule/page";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { useWorkspaceSwitchWarning } from "@/components/workspaces/workspace-switcher";
import { ProgramSchedule, ProgramScheduleDraft } from "@/components/programs/program-schedule";
import { Balances, EditionDetails } from "@/components/programs/schedule-review";
import { reviewScheduleCsv, scheduleBalances, scheduleCsv, scheduleLinesCsv, type Schedule } from "@/lib/programs/schedule";
import { mayHaveUnsavedWork } from "@/lib/ui/unsaved-work";

const year = { label: "One", start: "2025-02-01", end: "2026-01-31" };
const line = { project: "Ramp", phase: "Design", fund: "CMAQ", year: "One", amount: "100000" };
const before: Schedule = { years: [year], lines: [], limits: [{ fund: "CMAQ", year: "One", amount: "75000" }] };
const after = { ...before, lines: [line] };
const current = { kind: "correction" as const, revision: 3, content_json: before, source_note: "Program", based_on: 1,
  decision_body: "Board", decision_day: "2025-01-02", decision_reference: "Minutes", reason: "Transcription", recorded_at: "2025-02-02T12:00:00Z" };
const draft = { ...current, kind: "draft", revision: 4, based_on: 3, content_json: after, reason: null, decision_body: null };
const sample = { latest: 4, current, selected: draft };
const workspaceId = crypto.randomUUID();
const props = { workspaceId, userId: "person", programId: "program", projects: [], canEdit: true, canRecord: true };
function Funding({ active = true, ...options }: Omit<React.ComponentProps<typeof ProgramScheduleDraft>, "children"> & { active?: boolean }) {
  return <ProgramScheduleDraft {...options}>
    <PageTabPanel tabKey="funding" active={active}><ProgramSchedule /></PageTabPanel>
  </ProgramScheduleDraft>;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("programming schedule", () => {
  it("carries removed lines, preserves unknown limits and computes balances in whole cents, including large sums", () => {
    const old = { ...before, lines: [{ ...line, fund: "Old" }] };
    expect(scheduleBalances(old, after)).toMatchObject([
      { fund: "CMAQ", before: BigInt(0), change: BigInt(10000000), available: BigInt(-2500000) },
      { fund: "Old", after: BigInt(0), change: BigInt(-10000000), limit: null, available: null },
    ]);
    expect(scheduleBalances(undefined, { ...after, lines: Array(10000).fill({ ...line, amount: "9999999999.99" }) })[0].after)
      .toBe(BigInt("9999999999990000"));
    expect(scheduleBalances(undefined, { ...after, lines: [{ ...line, amount: "0.01" }, { ...line, amount: "0.02" }] })[0].after).toBe(BigInt(3));
  });

  it("prints both calendars, labels a correction and shows the same shortfall and unknown as CSV", () => {
    const next = { ...after, years: [{ ...year, start: "2025-03-05" }], lines: [line, { ...line, fund: "=A1" }] };
    render(<><EditionDetails edition={current} full /><EditionDetails edition={{ ...current, kind: "adopted", content_json: next }} full />
      <Balances before={before} after={next} /></>);
    expect(screen.getByText(/Recording correction/)).toHaveTextContent("Edition 3");
    expect(screen.getByText(/^One · February 1, 2025/)).toBeVisible();
    expect(screen.getByText(/^One · March 5, 2025/)).toBeVisible();
    expect(screen.getByText("-$25,000.00")).toHaveClass("text-destructive");
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
    const csv = scheduleCsv(before, next);
    expect(csv).toContain("CMAQ,One,2025-02-01,2026-01-31,2025-03-05,2026-01-31,0.00,100000.00,100000.00,75000.00,-25000.00");
    expect(csv).toContain("'=A1,One");
    expect(csv).toContain(",Unknown,Unknown");
    expect(scheduleLinesCsv({ ...before, lines: [{ ...line, project: "+A1", phase: "@B2", fund: "-C3", year: "=D4" }] }))
      .toContain("'+A1,'@B2,'-C3,'=D4,100000");
  });

  it("flags disjoint dates even when the label and total have not changed", () => {
    const moved = { ...after, years: [{ ...year, start: "2027-02-01", end: "2028-01-31" }] };
    render(<Balances before={after} after={moved} />);
    expect(screen.getByText(/Dates changed/)).toHaveTextContent(/2025.*2026.*2027.*2028/);
    expect(scheduleCsv(after, moved)).toContain("Dates changed");
    expect(scheduleCsv(after, after)).not.toContain("Dates changed");
  });

  it("reviews Excel rows with a BOM, quoted newlines, mixed spelling, bad grouping and sub-cent money", async () => {
    const csv = '\ufeffProject;Fund;Phase;Year;Amount\r\n"Park\r\nWest";CMAQ;Design;One;$1,234.50\r\n' +
      'South;cmaq;Design;One;4\r\nEast;Other;Design;One;1.001\r\nWest;Other;Design;One;1,23\r\nHill;Other;Design;Two;2';
    expect(await reviewScheduleCsv(csv, before)).toMatchObject([
      { row: 2, line: { project: "Park\r\nWest", amount: "1234.50" } },
      { row: 3, error: expect.stringContaining("CMAQ") },
      { row: 4, error: expect.stringContaining("decimal") },
      { row: 5, error: expect.stringContaining("dollars") },
      { row: 6, error: expect.stringContaining("year") },
    ]);
  });

  it("skips a row with a NUL without dropping a valid row", async () => {
    const rows = await reviewScheduleCsv("project,phase,fund,year,amount\nPa\0rk,Design,CMAQ,One,1\nHill,Design,CMAQ,One,2", before);
    expect(rows).toMatchObject([
      { row: 2, error: expect.stringContaining("character") },
      { row: 3, line: { project: "Hill" } },
    ]);
  });

  it("opens the requested printed draft with both calendars and all lines", async () => {
    const selected = { ...draft, content_json: { ...after, years: [{ ...year, start: "2025-02-02" }],
      lines: [...Array(25).fill({ ...line, amount: "0" }), { ...line, project: "Last row" }] } };
    const fetch = vi.fn(async () => Response.json({ ...sample, title: "Program", selected }));
    vi.stubGlobal("fetch", fetch);
    const programId = crypto.randomUUID();
    await act(async () => { render(<Suspense><SchedulePrintPage params={Promise.resolve({ programId })} searchParams={Promise.resolve({ workspaceId, revision: "4" })} /></Suspense>); });
    expect(await screen.findByText("Last row")).toBeVisible();
    expect(fetch).toHaveBeenCalledWith(`/api/programs/${programId}/schedule?workspaceId=${workspaceId}&revision=4`, expect.objectContaining({ cache: "no-store" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Draft amendment · Edition 4");
    expect(screen.getByText(/^One · February 1, 2025/)).toBeVisible();
    expect(screen.getByText(/^One · February 2, 2025/)).toBeVisible();
    expect(screen.getByText("-$25,000.00")).toBeVisible();
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible();
  });

  it("prints the removed source only with the original edition", async () => {
    const selected = { ...current, revision: 4, based_on: current.revision, source_note: null };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...sample, title: "Sample", selected })));
    const programId = crypto.randomUUID();
    await act(async () => { render(<Suspense><SchedulePrintPage params={Promise.resolve({ programId })} searchParams={Promise.resolve({ workspaceId, revision: "4" })} /></Suspense>); });
    expect((await screen.findByRole("heading", { name: "Before" })).parentElement).toHaveTextContent("Source · Program");
    expect(screen.getByRole("heading", { name: "After" }).parentElement).not.toHaveTextContent("Source");
  });

  it("distinguishes failed reads and a missing opening", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ current: null, selected: null, latest: 0 })));
    render(<Funding {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No opening schedule recorded")).toBeNull();
    click("Try again");
    expect(await screen.findByText("No opening schedule recorded")).toBeVisible();
  });

  it("keeps editing off the viewer screen and refuses a stale adoption", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...sample, selected: { ...draft, based_on: 1 } })));
    const { rerender } = render(<Funding {...props} canEdit={false} canRecord={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Review and save");
    expect(screen.queryByText("Edit draft")).toBeNull();
    rerender(<Funding {...props} />);
    expect(await screen.findByText("Edit draft")).toBeVisible();
    expect(screen.queryByText("Record adoption")).toBeNull();
  });

  it("waits for CSV confirmation, restores edits on reload, warns before leaving and sends only reviewed rows", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => init.method === "POST"
      ? Response.json({ error: "Check the phase." }, { status: 422 }) : Response.json({ ...sample, selected: null, latest: 3 }));
    vi.stubGlobal("fetch", fetch);
    const panel = <Funding {...props} canRecord={false} />;
    const view = render(panel);
    await screen.findByText("Draft amendment");
    click("Draft amendment");
    const csv = 'project,phase,fund,year,amount\nPark,Design,CMAQ,One,"$1,240"\nHill,Design,CMAQ,One,1.234';
    fireEvent.change(screen.getByLabelText(/Import CSV/), { target: { files: [{ size: csv.length, arrayBuffer: () => new TextEncoder().encode(csv) }] } });
    expect(await screen.findByText(/Row 3/)).toHaveTextContent("Skipped");
    expect(screen.getByText(/Row 2/)).toHaveTextContent("Park");
    expect(screen.getByText("Save draft")).toBeDisabled();
    click("Add reviewed rows");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(mayHaveUnsavedWork()).toBe(true);
    view.unmount();
    render(panel);
    await screen.findByDisplayValue("Park");
    await waitFor(() => expect(screen.getByText("Save draft")).toBeEnabled());
    click("Save draft");
    expect(await screen.findByText("Check the phase.")).toBeVisible();
    expect(screen.getByDisplayValue("Park")).toBeVisible();
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1].body))).toMatchObject({
      workspaceId, expected: 3, entry: { kind: "draft", content: { lines: [{ project: "Park", amount: "1240" }] } },
    });
  });

  it("warns on a workspace switch after hiding a button-only edit and lets the planner keep editing", async () => {
    const switched = vi.fn();
    function Program({ funding }: { funding: boolean }) {
      const { canSwitch, confirmDialog } = useWorkspaceSwitchWarning();
      return <>
        <button onClick={async () => { if (await canSwitch()) switched(); }}>Other workspace</button>
        {confirmDialog}
        <Funding {...props} active={funding} />
      </>;
    }
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(sample)));
    const view = render(<Program funding={false} />);
    expect(fetch).not.toHaveBeenCalled();
    view.rerender(<Program funding />);
    fireEvent.click(await screen.findByText("Edit draft"));
    click("Remove line");
    expect(mayHaveUnsavedWork()).toBe(true);
    view.rerender(<Program funding={false} />);
    expect(screen.getByText("Save draft")).not.toBeVisible();
    expect(mayHaveUnsavedWork()).toBe(true);
    click("Other workspace");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Switch workspace?");
    click("Keep editing");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(switched).not.toHaveBeenCalled();
    view.rerender(<Program funding />);
    await screen.findByText("Save draft");
    expect(screen.queryByLabelText("Project")).toBeNull();
    expect(screen.getByText("Save draft")).toBeVisible();
    click("Cancel edits");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel edits" }));
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
  });

  it.each([
    ["Enter opening schedule", "Source document"],
    ["Correct entry", "Reason for correction"],
    ["Record adoption", "Adopting body"],
  ])("recovers %s after a member reload with Funding hidden", async (action, label) => {
    const data = action === "Enter opening schedule" ? { latest: 0, current: null, selected: null } : sample;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(data)));
    const admin = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText(action));
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Unfinished decision" } });
    admin.unmount();
    const member = render(<Funding {...props} active={false} canRecord={false} />);
    member.rerender(<Funding {...props} canRecord={false} />);
    await screen.findByText(data.current ? "Edit draft" : "No opening schedule recorded");
    expect(screen.queryByDisplayValue("Unfinished decision")).toBeNull();
    expect(mayHaveUnsavedWork()).toBe(false);
    member.unmount();
    render(<Funding {...props} />);
    await screen.findByText(data.current ? "In force · Edition 3" : "No opening schedule recorded");
    expect(screen.getByLabelText(label)).toHaveValue("Unfinished decision");
    expect(mayHaveUnsavedWork()).toBe(true);
  });

  it("keeps a member amendment separate from a correction across changes of authority", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(sample)));
    const view = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Correct entry"));
    fireEvent.change(screen.getByLabelText("Reason for correction"), { target: { value: "Wrong date" } });
    click("Record correction");
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Wrong date");
    view.rerender(<Funding {...props} canRecord={false} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByLabelText("Reason for correction")).toBeNull();
    fireEvent.click(await screen.findByText("Edit draft"));
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "New ramp" } });
    view.unmount();
    render(<Funding {...props} />);
    expect(await screen.findByLabelText("Reason for correction")).toHaveValue("Wrong date");
    click("Cancel edits");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel edits" }));
    expect(await screen.findByLabelText("Project")).toHaveValue("New ramp");
    expect(screen.queryByLabelText("Reason for correction")).toBeNull();
  });

  function delaySave() {
    let reply!: (response: Response) => void;
    const response = new Promise<Response>(resolve => { reply = resolve; });
    const saves: string[] = [];
    let saved = false;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") {
        if (!saved) return Response.json(sample);
        return Response.json(JSON.parse(saves[0]).entry.kind === "draft"
          ? { latest: 5, current, selected: { ...draft, revision: 5, content_json: JSON.parse(saves[0]).entry.content } }
          : { latest: 5, current: { ...current, revision: 5, reason: JSON.parse(saves[0]).entry.reason }, selected: draft });
      }
      saves.push(String(init.body));
      return response;
    }));
    return { saves, finish: async (status = 200) => act(async () => {
      saved = status === 200;
      reply(Response.json(saved ? { revision: 5 } : { error: "Check the project." }, { status }));
    }) };
  }

  async function submitCorrection() {
    fireEvent.click(await screen.findByText("Correct entry"));
    fireEvent.change(screen.getByLabelText("Reason for correction"), { target: { value: "Wrong date" } });
    click("Record correction");
    const dialog = await screen.findByRole("alertdialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Record correction" })); });
  }

  it.each([
    ["draft", "before"], ["draft", "after"], ["correction", "before"], ["correction", "after"],
  ])("retires only the saved %s when the program reopens %s the reply", async (kind, when) => {
    const { saves, finish } = delaySave();
    const view = render(<Funding {...props} />);
    if (kind === "correction") await submitCorrection();
    else {
      fireEvent.click(await screen.findByText("Edit draft"));
      fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Submitted ramp" } });
      click("Save draft");
    }
    await waitFor(() => expect(saves).toHaveLength(1));
    view.unmount();
    if (when === "before") {
      render(<Funding {...props} />);
      expect(screen.queryByText("Retry")).toBeNull();
      expect(mayHaveUnsavedWork()).toBe(true);
    }
    await finish();
    if (when === "after") render(<Funding {...props} />);
    await screen.findByText(/In force · Edition/);
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.queryByText("Cancel edits")).toBeNull();
    expect(mayHaveUnsavedWork()).toBe(false);
    expect(screen.getByText(kind === "draft" ? "Draft amendment · Edition 5" : "In force · Edition 5")).toBeVisible();
    expect(sessionStorage.length).toBe(0);
    expect(saves).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(3); // One read per visit and the original save.
  });

  it.each([409, 422])("restores a refused %i amendment retry after the original tab closes", async status => {
    const saves: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json(saves.length && status === 409
        ? { ...sample, latest: 5, selected: { ...draft, revision: 5 } } : sample);
      saves.push(String(init.body));
      if (saves.length === 1) throw new Error("No reply");
      return Response.json({ error: "Check the project." }, { status });
    }));
    const view = render(<Funding {...props} canRecord={false} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Refused ramp" } });
    click("Save draft");
    await screen.findByText("Retry");
    view.unmount();
    sessionStorage.clear();
    const other = render(<Funding {...props} canRecord={false} />);
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText(/retry was refused/i);
    expect(saves).toEqual([saves[0], saves[0]]);
    expect(localStorage.length).toBe(0);
    expect(screen.getByLabelText("Project")).toHaveValue("Refused ramp");
    expect(screen.getByLabelText("Project")).toBeEnabled();
    expect(mayHaveUnsavedWork()).toBe(true);
    other.unmount();
    render(<Funding {...props} />);
    await screen.findByText("In force · Edition 3");
    expect(screen.getByLabelText("Project")).toHaveValue("Refused ramp");
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Repaired ramp" } });
    if (status === 409) {
      expect(screen.getByRole("region", { name: "Changes from edition 5" })).toHaveTextContent(/Ramp.*Repaired ramp/);
      click("Replace draft");
      expect(saves).toHaveLength(2);
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Replace draft" }));
    } else click("Save draft");
    await waitFor(() => expect(saves).toHaveLength(3));
    expect(JSON.parse(saves[2])).toMatchObject({ expected: status === 409 ? 5 : 4,
      entry: { content: { lines: [{ project: "Repaired ramp" }] } } });
    expect(JSON.parse(saves[2]).requestId).not.toBe(JSON.parse(saves[0]).requestId);
  });

  const decision = { decisionBody: "Council", decisionDay: "2025-01-04", decisionReference: "Minutes 5" };
  const correction = { kind: "correction", ...decision, sourceNote: null, reason: "Wrong limit",
    content: { ...before, limits: [{ ...before.limits[0], amount: "90000" }] } };
  const opening = { kind: "opening", ...decision, sourceNote: "Exhibit A",
    content: { ...after, lines: [{ ...line, amount: "91000" }] } };
  const adoption = { kind: "adopted", ...decision };
  const entryKey = `program-schedule:${props.userId}:${workspaceId}:${props.programId}`;
  // The sending tab closed after losing its reply. Only the exact request remains.
  function lostDecision(entry: typeof correction | typeof opening | typeof adoption) {
    const command = { workspaceId, expected: entry.kind === "opening" ? 0 : 4, requestId: crypto.randomUUID(), entry };
    localStorage.setItem(entryKey, JSON.stringify(command));
    return command;
  }

  it.each([correction, opening, adoption])("keeps the refused $kind tied to its original revision", async entry => {
    const command = lostDecision(entry);
    const newer = { latest: 6, current: { ...current, revision: 5 }, selected: { ...draft, revision: 6, based_on: 5 } };
    const saves: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json(newer);
      saves.push(String(init.body));
      return Response.json({ error: "Changed" }, { status: 409 });
    }));
    const view = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText(/retry was refused/i);
    expect(saves.map(text => JSON.parse(text))).toEqual([command]);
    expect(localStorage.length).toBe(0);
    view.unmount();
    const member = render(<Funding {...props} canRecord={false} />);
    await screen.findByText("In force · Edition 5");
    expect(screen.queryByDisplayValue(decision.decisionReference)).toBeNull();
    expect(screen.getByText("Edit draft")).toBeEnabled();
    member.rerender(<Funding {...props} />);
    expect(await screen.findByLabelText("Resolution or minutes reference")).toHaveValue(decision.decisionReference);
    expect(screen.getByLabelText("Adopting body")).toHaveValue(decision.decisionBody);
    expect(screen.getByLabelText("Date adopted")).toHaveValue(decision.decisionDay);
    expect(JSON.parse(sessionStorage.getItem(entryKey + ":entry")!)).toMatchObject({ expected: command.expected, kind: entry.kind });
    expect(screen.queryByRole("region", { name: "Changes from edition 5" })).toBeNull();
    expect(screen.getByText(entry.kind === "correction" ? "Record correction" : "Record adoption")).toBeDisabled();
    expect(mayHaveUnsavedWork()).toBe(true);
    if (entry.kind === "correction") {
      expect(screen.getByLabelText("Reason for correction")).toHaveValue("Wrong limit");
      expect(screen.getByLabelText("Limit")).toHaveValue("90000");
    } else if (entry.kind === "opening") {
      expect(screen.getByLabelText("Source document")).toHaveValue("Exhibit A");
      expect(screen.getByLabelText("Amount")).toHaveValue("91000");
    } else expect(screen.getByText("Adoption of draft 4")).toBeVisible();
    expect(saves).toHaveLength(1);
  });

  it.each([opening, correction])("keeps a refused $kind alongside a separate decision across navigation", async entry => {
    const { finish, saves } = delaySave();
    const editor = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Correct entry"));
    fireEvent.change(screen.getByLabelText("Reason for correction"), { target: { value: "Local reason" } });
    editor.unmount();
    const command = lostDecision(entry);
    const retry = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Retry"));
    retry.unmount();
    await finish(422);
    render(<Funding {...props} />);
    await screen.findByText("In force · Edition 3");
    expect(JSON.parse(saves[0])).toEqual(command);
    expect(screen.getByLabelText("Reason for correction")).toHaveValue("Local reason");
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.getByText(/Another decision/)).toBeVisible();
    click("Cancel edits");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel edits" }));
    expect(await screen.findByDisplayValue("Minutes 5")).toBeEnabled();
    if (entry.kind === "opening") {
      expect(screen.getByLabelText("Amount")).toHaveValue("91000");
      expect(screen.getByText("Record adoption")).toBeDisabled();
    } else {
      expect(screen.getByLabelText("Limit")).toHaveValue("90000");
      expect(screen.getByLabelText(/Source document/)).toHaveValue("");
      expect(screen.getByLabelText("Reason for correction")).toHaveValue("Wrong limit");
      expect(screen.getByText("Record correction")).toBeEnabled();
    }
  });

  it("repairs a retired link without losing or reassigning the refused adoption", async () => {
    const command = lostDecision(adoption);
    const linked = { ...after, lines: [{ ...line, projectId: crypto.randomUUID() }] };
    const saves: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") {
        const saved = saves.length === 2;
        const revision = saved ? 5 : 4;
        return Response.json({ latest: revision, current, selected: { ...draft, revision,
          content_json: saved ? JSON.parse(saves[1]).entry.content : linked } });
      }
      saves.push(String(init.body));
      return saves.length === 1 ? Response.json({ error: "Check the project link." }, { status: 422 })
        : Response.json({ revision: 5 });
    }));
    const view = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText(/retry was refused/i);
    expect(JSON.parse(saves[0])).toEqual(command);
    expect(screen.getByLabelText("Adopting body")).toHaveValue("Council");
    click("Edit draft");
    click("Keep name only");
    expect(screen.getByLabelText("Project")).toHaveValue("Ramp");
    view.unmount();
    render(<Funding {...props} />);
    await screen.findByText("In force · Edition 3");
    expect(screen.queryByText("Keep name only")).toBeNull();
    expect(screen.getByText(/keeps the adoption details for draft 4/)).toBeVisible();
    click("Save draft");
    await screen.findByText("Draft amendment · Edition 5");
    expect(saves).toHaveLength(2);
    expect(JSON.parse(saves[1]).requestId).not.toBe(command.requestId);
    expect(JSON.parse(saves[1]).entry).toEqual({ kind: "draft", sourceNote: "Program",
      content: { ...after, lines: [{ ...line, projectId: null }] } });
    expect(screen.getByText("Adoption of draft 4")).toBeVisible();
    expect(screen.getByLabelText("Resolution or minutes reference")).toHaveValue("Minutes 5");
    expect(screen.getByText("Record adoption")).toBeDisabled();
  });

  it("requires review of the same decision after a refused correction and a newer draft", async () => {
    const command = lostDecision(correction);
    const saves: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json({ ...sample, latest: 5, selected: { ...draft, revision: 5 } });
      saves.push(String(init.body));
      return saves.length === 1 ? Response.json({ error: "Changed" }, { status: 409 })
        : Response.json({ revision: 6 });
    }));
    const view = render(<Funding {...props} />);
    await screen.findByText("In force · Edition 3");
    click("Retry");
    await screen.findByText(/retry was refused/i);
    view.unmount();
    render(<Funding {...props} />);
    expect(await screen.findByRole("region", { name: "Changes from edition 3" })).toHaveTextContent(/75000.*90000/);
    click("Confirm correction");
    expect(saves).toHaveLength(1);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirm correction" }));
    await screen.findByText("Saved edition 6.");
    expect(JSON.parse(saves[1])).toMatchObject({ expected: 5, entry: command.entry });
    expect(JSON.parse(saves[1]).requestId).not.toBe(command.requestId);
  });

  it.each(["before", "after"])("keeps both amendments when the program reopens %s a refused retry", async when => {
    const { saves, finish } = delaySave();
    const local = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Local work" } });
    local.unmount();
    // A separate tab lost its reply and closed. Only its shared request remains.
    const key = `program-schedule:${props.userId}:${workspaceId}:${props.programId}:amendment`;
    const command = { workspaceId, expected: 4, requestId: crypto.randomUUID(), entry: {
      kind: "draft", content: { ...after, lines: [{ ...line, project: "Recovered work" }] },
    } };
    localStorage.setItem(key, JSON.stringify(command));
    const retry = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Retry"));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(JSON.parse(saves[0])).toEqual(command);
    retry.unmount();
    if (when === "before") render(<Funding {...props} />);
    await finish(422);
    if (when === "after") render(<Funding {...props} />);
    await screen.findByText("In force · Edition 3");
    expect(screen.getByLabelText("Project")).toHaveValue("Local work");
    expect(screen.getByText(/Another amendment/)).toBeVisible();
    click("Cancel edits");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel edits" }));
    expect(await screen.findByDisplayValue("Recovered work")).toBeEnabled();
    expect(screen.queryByText("Retry")).toBeNull();
    expect(mayHaveUnsavedWork()).toBe(true);
    expect(saves).toHaveLength(1);
  });

  it("preserves a newer tab request and a changed session copy after a delayed success", async () => {
    const { saves, finish } = delaySave();
    const view = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    click("Save draft");
    view.unmount();
    await waitFor(() => expect(saves).toHaveLength(1));
    const key = `program-schedule:${props.userId}:${workspaceId}:${props.programId}:amendment`;
    const next = { ...JSON.parse(saves[0]), requestId: crypto.randomUUID(), expected: 5 };
    next.entry.content.lines[0].project = "Another tab";
    localStorage.setItem(key, JSON.stringify(next));
    const local = JSON.parse(sessionStorage.getItem(key)!);
    local.content.lines[0].project = "Later edits";
    sessionStorage.setItem(key, JSON.stringify(local));
    await finish();
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(next);
    render(<Funding {...props} />);
    await screen.findByText("Draft amendment · Edition 5");
    expect(screen.getByLabelText("Project")).toHaveValue("Later edits");
    expect(screen.getByText("Retry")).toBeEnabled();
    expect(saves).toHaveLength(1);
  });

  it.each(["admin", "viewer"])("keeps a delayed draft save locked after switching to %s and refreshes the active editor", async role => {
    const { saves, finish } = delaySave();
    const view = render(<Funding {...props} canRecord={false} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    click("Save draft");
    view.rerender(<Funding {...props} canEdit={role === "admin"} canRecord={role === "admin"} />);
    await screen.findByText("In force · Edition 3");
    if (role === "admin") expect(screen.getByLabelText("Project")).toBeDisabled();
    else expect(screen.queryByLabelText("Project")).toBeNull();
    await finish();
    expect(await screen.findByText("Draft amendment · Edition 5")).toBeVisible();
    view.unmount();
    render(<Funding {...props} />);
    await screen.findByText("Draft amendment · Edition 5");
    expect(screen.queryByLabelText("Project")).toBeNull();
    expect(saves).toHaveLength(1);
    expect(mayHaveUnsavedWork()).toBe(false);
  });

  it("keeps a newer form version when a delayed draft save finishes", async () => {
    const { saves, finish } = delaySave();
    const view = render(<Funding {...props} canRecord={false} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    click("Save draft");
    view.rerender(<Funding {...props} />);
    await screen.findByText("In force · Edition 3");
    // Deliver an already queued input even if the remounted field is disabled.
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Newer project" } });
    expect(screen.getByLabelText("Project")).toHaveValue("Newer project");
    await finish();
    expect(JSON.parse(saves[0]).entry.content.lines[0].project).toBe("Ramp");
    view.unmount();
    render(<Funding {...props} />);
    expect(await screen.findByLabelText("Project")).toHaveValue("Newer project");
    expect(mayHaveUnsavedWork()).toBe(true);
  });

  it.each(["member", "viewer"])("retires a saved correction when its delayed reply reaches a %s", async role => {
    const { finish, saves } = delaySave();
    const view = render(<Funding {...props} />);
    await submitCorrection();
    await waitFor(() => expect(saves).toHaveLength(1));
    view.rerender(<Funding {...props} canEdit={role === "member"} canRecord={false} />);
    await screen.findByText("In force · Edition 3");
    expect(screen.queryByLabelText("Reason for correction")).toBeNull();
    await finish();
    expect(await screen.findByText("In force · Edition 5")).toBeVisible();
    view.rerender(<Funding {...props} />);
    await screen.findByText("In force · Edition 5");
    expect(screen.queryByLabelText("Reason for correction")).toBeNull();
    expect(screen.queryByText(/Cancel your edits/)).toBeNull();
    expect(mayHaveUnsavedWork()).toBe(false);
  });

  it("allows member saves alongside an unresolved decision and retries each with its own authority", async () => {
    const saves: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") {
        if (!saves.length) return Response.json(sample);
        const selected = saves.length === 1 ? draft : { ...draft, revision: 6, based_on: 5, content_json: JSON.parse(saves[1]).entry.content };
        return Response.json({ latest: Math.max(5, selected.revision), current: { ...current, revision: 5 }, selected });
      }
      saves.push(String(init.body));
      if (saves.length <= 2) throw new Error("No reply");
      return Response.json({ revision: saves.at(-1) === saves[0] ? 5 : 6 });
    }));
    const admin = render(<Funding {...props} />);
    await submitCorrection();
    await screen.findByText("Retry");
    admin.unmount();
    const member = render(<Funding {...props} canRecord={false} />);
    await screen.findByText("In force · Edition 5");
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.queryByLabelText("Reason for correction")).toBeNull();
    expect(screen.queryByText("Correct entry")).toBeNull();
    expect(screen.queryByText("Record adoption")).toBeNull();
    click("Edit draft");
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Member project" } });
    click("Save draft");
    await screen.findByText("Retry");
    expect(JSON.parse(saves[1])).toMatchObject({ expected: 5, entry: { kind: "draft" } });
    member.unmount();
    const other = render(<Funding {...props} userId="other" />);
    await screen.findByText("Edit draft");
    expect(screen.queryByText("Retry")).toBeNull();
    other.rerender(<Funding {...props} programId="other" />);
    await screen.findByText("Edit draft");
    expect(screen.queryByText("Retry")).toBeNull();
    other.unmount();
    const recovered = render(<Funding {...props} canRecord={false} />);
    expect(await screen.findByLabelText("Project")).toHaveValue("Member project");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved edition 6.");
    expect(saves[2]).toBe(saves[1]);
    expect(screen.queryByText("Retry")).toBeNull();
    recovered.rerender(<Funding {...props} />);
    expect(await screen.findByLabelText("Reason for correction")).toHaveValue("Wrong date");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved edition 5.");
    expect(saves[3]).toBe(saves[0]);
    expect(screen.getByText("Draft amendment · Edition 6")).toBeVisible();
    expect(mayHaveUnsavedWork()).toBe(false);
  });

  it("retries a draft from the original storage key without replacing different local edits", async () => {
    const key = `program-schedule:${props.userId}:${workspaceId}:${props.programId}`;
    const command = { workspaceId, expected: 4, requestId: crypto.randomUUID(), entry: { kind: "draft", content: after } };
    const fetch = vi.fn(async (_url: string, init: RequestInit) => Response.json(init.method === "POST" ? { revision: 5 } : sample));
    vi.stubGlobal("fetch", fetch);
    const view = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Other edits" } });
    view.unmount();
    localStorage.setItem(key, JSON.stringify(command));
    render(<Funding {...props} canRecord={false} />);
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved edition 5.");
    expect(JSON.parse(String(fetch.mock.calls.find(([, init]) => init.method === "POST")?.[1].body))).toEqual(command);
    expect(localStorage.getItem(key)).toBeNull();
    expect(screen.getByLabelText("Project")).toHaveValue("Other edits");
    expect(mayHaveUnsavedWork()).toBe(true);
  });

  it("keeps an invalid entry editable and sends the repaired draft without a retry", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(sample))
      .mockResolvedValueOnce(Response.json({ revision: 5 })).mockResolvedValueOnce(Response.json(sample));
    vi.stubGlobal("fetch", fetch);
    render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    const project = screen.getByLabelText("Project");
    fireEvent.change(project, { target: { value: "Pa\0rk" } });
    click("Save draft");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/project/i);
    expect(screen.getByText("Cancel edits")).toBeEnabled();
    fireEvent.change(project, { target: { value: "Park" } });
    click("Save draft");
    await screen.findByText("Saved edition 5.");
    expect(JSON.parse(fetch.mock.calls[1][1].body).entry.content.lines[0].project).toBe("Park");
  });

  it("confirms an existing decision, retries a lost reply with the same request and never sends a replacement schedule", async () => {
    const saves: string[] = [];
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json(sample);
      saves.push(String(init.body));
      if (saves.length === 1) throw new Error("No reply");
      return Response.json({ revision: 5 });
    });
    vi.stubGlobal("fetch", fetch);
    render(<Funding {...props} />);
    await screen.findByText("Record adoption");
    click("Record adoption");
    const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
    type("Adopting body","Council");
    type("Date adopted","2025-01-04");
    type("Resolution or minutes reference","Minutes 5");
    click("Record adoption");
    expect(saves).toHaveLength(0);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Record adoption" }));
    await screen.findByText("Retry");
    click("Retry");
    expect(await screen.findByText("Saved edition 5.")).toBeVisible();
    expect(saves[1]).toEqual(saves[0]);
    expect(JSON.parse(saves[0]).entry).toEqual({ kind: "adopted", decisionBody: "Council", decisionDay: "2025-01-04", decisionReference: "Minutes 5" });
    expect(screen.queryByLabelText("Adopting body")).toBeNull();
  });

  it("refuses a small CSV that takes the combined schedule over the database byte limit", async () => {
    // 1,249 lines fit (1,999,797 bytes). One more puts JSONB over the
    // limit even though compact JSON still fits in 2 MB.
    const large = { ...after, lines: Array(450).fill({ ...line, projectId: null, project: "界".repeat(500), amount: "1" }) };
    const csv = "project,phase,fund,year,amount\n" + (`${"界".repeat(500)},Design,CMAQ,One,1\n`).repeat(800);
    expect(new TextEncoder().encode(csv).length).toBeLessThan(2_000_000);
    expect((await reviewScheduleCsv(csv, { ...large, lines: large.lines.slice(1) })).length).toBe(800);
    await expect(reviewScheduleCsv(csv, large)).rejects.toThrow(/2 MB.*fewer rows/i);
  });

  it("keeps an opening and lost reply in the originating workspace across a move and reload", async () => {
    const saves: string[] = [];
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json({ current: null, latest: 0, selected: null });
      saves.push(String(init.body));
      throw new Error("Lost reply");
    });
    vi.stubGlobal("fetch", fetch);
    const panel = <Funding {...props} />;
    const view = render(panel);
    fireEvent.click(await screen.findByText("Enter opening schedule"));
    for (const [label, value] of [["Source document","Original"],["Year name","One"],["Start date",year.start],
      ["End date",year.end],["Adopting body","Board"],["Date adopted","2025-01-04"],["Resolution or minutes reference","Minutes"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    click("Record adoption");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Record adoption" }));
    await screen.findByText("Retry");
    view.unmount();
    const member = render(<Funding {...props} canRecord={false} />);
    await screen.findByText("No opening schedule recorded");
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.queryByDisplayValue("Original")).toBeNull();
    member.unmount();
    const moved = crypto.randomUUID();
    const next = render(<Funding {...props} workspaceId={moved} />);
    await screen.findByText("No opening schedule recorded");
    expect(screen.queryByDisplayValue("Original")).toBeNull();
    expect(screen.queryByText("Retry")).toBeNull();
    expect(fetch.mock.calls.at(-1)![0]).toContain(`workspaceId=${moved}`);
    next.unmount();
    render(panel);
    await screen.findByDisplayValue("Original");
    fireEvent.click(await screen.findByText("Retry"));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toBe(saves[0]);
    expect(JSON.parse(saves[0])).toMatchObject({ expected: 0, workspaceId });
  });

  it.each(["mounted", "away"])("shows both edits and confirms replacement before losing the reply while %s", async where => {
    let lose!: () => void;
    const lost = new Promise<Response>((_, reject) => { lose = () => reject(new Error("Lost reply")); });
    const second = { ...line, project: "Park" };
    const read = (amount: string, latest: number) => Response.json({ ...sample, latest,
      selected: { ...draft, revision: latest, content_json: { ...after, lines: [{ ...line, amount }, second] } } });
    const fetch = vi.fn().mockResolvedValueOnce(read("100", 4))
      .mockResolvedValueOnce(Response.json({ error: "Changed" }, { status: 409 }))
      .mockResolvedValueOnce(read("150", 5)).mockImplementationOnce(() => lost);
    if (where === "away") fetch.mockResolvedValueOnce(read("150", 5));
    fetch.mockResolvedValueOnce(Response.json({ revision: 6 })).mockResolvedValueOnce(read("100", 6));
    vi.stubGlobal("fetch", fetch);
    const view = render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    fireEvent.change(screen.getAllByLabelText("Amount")[1], { target: { value: "200" } });
    click("Save draft");
    const diff = await screen.findByRole("region", { name: "Changes from edition 5" });
    expect(diff).toHaveTextContent(/Line 1.*Ramp.*150.*Ramp.*100/);
    expect(diff).toHaveTextContent(/Line 2.*Park.*100000.*Park.*200/);
    expect(fetch).toHaveBeenCalledTimes(3);
    click("Replace draft");
    expect(fetch).toHaveBeenCalledTimes(3);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Replace draft" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    if (where === "away") view.unmount();
    await act(async () => lose());
    if (where === "away") render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved edition 6.");
    expect(screen.queryAllByLabelText("Amount")).toHaveLength(0);
    expect(fetch.mock.calls.at(-2)![1].body).toBe(fetch.mock.calls[3][1].body);
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toMatchObject({ expected: 5,
      entry: { kind: "draft", content: { lines: [{ amount: "100" }, { amount: "200" }] } } });
  });

  it("recovers a correction after a draft save and confirms corrected decision details", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(sample))
      .mockResolvedValueOnce(Response.json({ error: "Changed" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ...sample, latest: 5, selected: { ...draft, revision: 5 } }))
      .mockResolvedValueOnce(Response.json({ revision: 6 })).mockResolvedValueOnce(Response.json(sample));
    vi.stubGlobal("fetch", fetch);
    render(<Funding {...props} />);
    fireEvent.click(await screen.findByText("Correct entry"));
    expect(screen.getByLabelText("Date adopted")).toHaveValue(current.decision_day);
    fireEvent.change(screen.getByLabelText(/Source document/), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Adopting body"), { target: { value: "Council" } });
    fireEvent.change(screen.getByLabelText("Reason for correction"), { target: { value: "Wrong body" } });
    for (const label of ["Record correction", "Confirm correction"]) {
      fireEvent.click(await screen.findByText(label));
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent(/Council.*Minutes.*Wrong body/);
      fireEvent.click(within(dialog).getByRole("button", { name: label }));
    }
    await screen.findByText("Saved edition 6.");
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toMatchObject({ expected: 5,
      entry: { kind: "correction", sourceNote: null, decisionBody: "Council", decisionReference: "Minutes", reason: "Wrong body" } });
  });

  it("does not apply an old correction to a newly adopted decision", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(sample))
      .mockResolvedValueOnce(Response.json({ latest: 5, current: { ...current, revision: 5, kind: "adopted" }, selected: null }));
    vi.stubGlobal("fetch", fetch);
    const panel = <Funding {...props} />;
    const view = render(panel);
    fireEvent.click(await screen.findByText("Correct entry"));
    fireEvent.change(screen.getByLabelText("Reason for correction"), { target: { value: "Date error" } });
    view.unmount();
    render(panel);
    expect(await screen.findByText(/Cancel your edits/)).toBeVisible();
    expect(screen.getByDisplayValue("Date error")).toBeVisible();
    expect(screen.getByText("Record correction")).toBeDisabled();
  });

  it("can retain a project name when the open tab still lists an obsolete link", async () => {
    const project = { id: crypto.randomUUID(), name: "Ramp" };
    const selected = { ...draft, content_json: { ...after, lines: [{ ...line, projectId: project.id }] } };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...sample, selected }))
      .mockResolvedValueOnce(Response.json({ revision: 5 })).mockResolvedValueOnce(Response.json(sample));
    vi.stubGlobal("fetch", fetch);
    render(<Funding {...props} projects={[project]} />);
    fireEvent.click(await screen.findByText("Edit draft"));
    click("Keep name only");
    click("Save draft");
    await screen.findByText("Saved edition 5.");
    expect(JSON.parse(fetch.mock.calls[1][1].body).entry.content.lines[0]).toEqual({ ...line, projectId: null });
  });

  it("keeps every balance on the print view and flags shortfalls beyond the first screen", () => {
    const many = { ...after, lines: Array.from({ length: 51 }, (_, i) => ({ ...line, fund: "A" + i })).concat(line) };
    const { rerender } = render(<Balances after={many} />);
    expect(screen.getByText(/1 more over limit/)).toBeVisible();
    expect(screen.queryByText("-$25,000.00")).toBeNull();
    rerender(<Balances after={many} full />);
    expect(screen.getByText("-$25,000.00")).toBeVisible();
    expect(screen.queryByText(/More balances/)).toBeNull();
  });

  it("renders a 2,000-line record without mounting 2,000 controls", async () => {
    const large = { ...current, content_json: { ...after, lines: Array.from({ length: 2000 }, (_, i) => ({ ...line, fund: "Fund " + i })) } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ latest: 3, current: large, selected: null })));
    const start = performance.now();
    render(<Funding {...props} />);
    await screen.findByText("Project lines (2000)");
    const read = performance.now();
    expect(screen.getByText("More balances (50 of 2001)")).toBeVisible();
    click("Draft amendment");
    const opened = performance.now();
    expect(screen.getAllByLabelText("Project")).toHaveLength(10);
    expect(screen.getAllByText("Ramp")).toHaveLength(25);
    fireEvent.change(screen.getByLabelText("Lines"), { target: { value: "199" } });
    expect(screen.getByText("Line 2000")).toBeVisible();
    console.info("Schedule render and open editor, ms", Math.round(read - start), Math.round(opened - read));
  });
});
