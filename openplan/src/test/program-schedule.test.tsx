import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, Suspense } from "react";
import SchedulePrintPage from "@/app/(app)/programs/[programId]/schedule/page";
import { ProgramSchedule } from "@/components/programs/program-schedule";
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
const props = { userId: "person", programId: "program", projects: [], canEdit: true, canRecord: true };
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
    expect(screen.getByText(/February 1, 2025/)).toBeVisible();
    expect(screen.getByText(/March 5, 2025/)).toBeVisible();
    expect(screen.getByText("-$25,000.00")).toHaveClass("text-destructive");
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
    const csv = scheduleCsv(before, next);
    expect(csv).toContain("CMAQ,One,2025-02-01,2026-01-31,2025-03-05,2026-01-31,0.00,100000.00,100000.00,75000.00,-25000.00");
    expect(csv).toContain("'=A1,One");
    expect(csv).toContain(",Unknown,Unknown");
    expect(scheduleLinesCsv({ ...before, lines: [{ ...line, project: "+A1", phase: "@B2", fund: "-C3", year: "=D4" }] }))
      .toContain("'+A1,'@B2,'-C3,'=D4,100000");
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

  it("opens the requested printed draft with both calendars and all lines", async () => {
    const selected = { ...draft, content_json: { ...after, years: [{ ...year, start: "2025-02-02" }],
      lines: [...Array(25).fill({ ...line, amount: "0" }), { ...line, project: "Last row" }] } };
    const fetch = vi.fn(async () => Response.json({ ...sample, title: "Program", selected }));
    vi.stubGlobal("fetch", fetch);
    const programId = crypto.randomUUID();
    await act(async () => { render(<Suspense><SchedulePrintPage params={Promise.resolve({ programId })} searchParams={Promise.resolve({ revision: "4" })} /></Suspense>); });
    expect(await screen.findByText("Last row")).toBeVisible();
    expect(fetch).toHaveBeenCalledWith(`/api/programs/${programId}/schedule?revision=4`, expect.objectContaining({ cache: "no-store" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Draft amendment · Edition 4");
    expect(screen.getByText(/February 1, 2025/)).toBeVisible();
    expect(screen.getByText(/February 2, 2025/)).toBeVisible();
    expect(screen.getByText("-$25,000.00")).toBeVisible();
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible();
  });

  it("distinguishes failed reads and a missing opening", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ current: null, selected: null, latest: 0 })));
    render(<ProgramSchedule {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No opening schedule recorded")).toBeNull();
    click("Try again");
    expect(await screen.findByText("No opening schedule recorded")).toBeVisible();
  });

  it("keeps editing off the viewer screen and refuses a stale adoption", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...sample, selected: { ...draft, based_on: 1 } })));
    const { rerender } = render(<ProgramSchedule {...props} canEdit={false} canRecord={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Review and save");
    expect(screen.queryByText("Edit draft")).toBeNull();
    rerender(<ProgramSchedule {...props} />);
    expect(screen.getByText("Edit draft")).toBeVisible();
    expect(screen.queryByText("Record adoption")).toBeNull();
  });

  it("waits for CSV confirmation, restores edits on reload, warns before leaving and sends only reviewed rows", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => init.method === "POST"
      ? Response.json({ error: "Check the phase." }, { status: 422 }) : Response.json({ ...sample, selected: null, latest: 3 }));
    vi.stubGlobal("fetch", fetch);
    const panel = <ProgramSchedule {...props} canRecord={false} />;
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
      expected: 3, entry: { kind: "draft", content: { lines: [{ project: "Park", amount: "1240" }] } },
    });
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
    render(<ProgramSchedule {...props} />);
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

  it("renders a 2,000-line record without mounting 2,000 controls", async () => {
    const large = { ...current, content_json: { ...after, lines: Array(2000).fill(line) } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ latest: 3, current: large, selected: null })));
    const start = performance.now();
    render(<ProgramSchedule {...props} />);
    await screen.findByText("Project lines (2000)");
    const read = performance.now();
    click("Draft amendment");
    const opened = performance.now();
    expect(screen.getAllByLabelText("Project")).toHaveLength(10);
    expect(screen.getAllByText("Ramp")).toHaveLength(25);
    fireEvent.change(screen.getByLabelText("Lines"), { target: { value: "199" } });
    expect(screen.getByText("Line 2000")).toBeVisible();
    console.info("Schedule render and open editor, ms", Math.round(read - start), Math.round(opened - read));
  });
});
