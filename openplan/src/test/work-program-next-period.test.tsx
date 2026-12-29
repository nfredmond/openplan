import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WorkProgramCalendar } from "@/components/programs/work-program/display";
import { PeriodReporting } from "@/components/programs/work-program/period-reporting";
import { managementCommandSchema, type ManagementCommand, type ReportingPeriod } from "@/lib/programs/work-program/reporting";
import type { WorkProgramDraft } from "@/lib/programs/work-program/schema";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * A QUARTERLY REPORT STARTS FROM THE LAST ONE, AND ITS CUTOFF IS A DATE AND TIME.
 *
 * Open items carry forward; facts about the new quarter start blank. The cutoff
 * decides which costs count, so a cutoff nobody edits goes back exactly as
 * stored, and one picked on the workspace clock is the right instant on both
 * sides of a clock change. Expected instants are worked out by hand.
 */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ELEMENTS = [1, 2, 3, 4].map(uuid);
const TASK = uuid(11);
const CUTOFF = "2026-10-05T18:03:11.123456+00:00";

function revision(n: number, elementIds: string[]) {
  const elements = elementIds.map((id, i) => ({ id, code: `10${i}`, title: `Element ${i + 1}`, tasks: i === 0 ? [{ id: TASK, description: "Data collection" }] : [] }));
  return { id: uuid(100 + n), revision: n, content_sha256: "a".repeat(64), source_ids: [], content_json: { periodStart: "2026-07-01", periodEnd: "2027-06-30", elements } as unknown as WorkProgramDraft };
}
const q1: ReportingPeriod = {
  id: uuid(50), name: "Q1", starts_on: "2026-07-01", ends_on: "2026-09-30", baseline_id: uuid(101), source_cutoff: CUTOFF, version: 3, state: "issued", note: "Q1 note", review_snapshot: null,
  progress: ELEMENTS.map((elementId, i) => ({ elementId, taskId: i === 0 ? TASK : null, asOf: "2026-09-30", completed: `Done ${i + 1}`, outstanding: `Open ${i + 1}`, issues: `Issue ${i + 1}`, remainingHours: "10", remainingCost: "500.00", estimateBasis: "Staff estimate" })),
};
const adoption = (id: string) => ({ id: `adopt-${id}`, revision_id: id, kind: "adoption", payload: {} });

function open({ periods = [q1], actuals = [], cutoff, revisions = [revision(1, ELEMENTS), revision(2, ELEMENTS.slice(1))], events = [adoption(uuid(101))], calendar = { timeZone: "America/Denver", source: "workspace_setting" } }: { actuals?: object[]; cutoff?: string; revisions?: ReturnType<typeof revision>[]; periods?: ReportingPeriod[]; events?: { id: string; revision_id: string; kind: string; payload: { targetEventId?: string } }[]; calendar?: WorkspaceCalendar | null } = {}) {
  const save = vi.fn<(command: ManagementCommand) => Promise<boolean>>(async () => true);
  const data = { canManage: true, staff: [], actuals, cutoff, reports: [], periods, events, revisions };
  const panel = (change: object) => <WorkProgramCalendar calendar={calendar}>
    <PeriodReporting programId={uuid(9)} data={{ ...data, ...change } as never} save={save} disabled={false} />
  </WorkProgramCalendar>;
  const { rerender } = render(panel({}));
  return Object.assign(save, { reload: (change: object) => rerender(panel(change)) });
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function saved(save: ReturnType<typeof open>) {
  click("Save reporting period");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  return managementCommandSchema.parse(save.mock.calls[0][0]) as Extract<ManagementCommand, { kind: "period" }>;
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("starting a period from the last one", () => {
  it("carries the elements and open items, and leaves the new facts blank", async () => {
    const save = open({ periods: [{ ...q1, id: uuid(49), name: "Older", ends_on: "2026-06-30" }, q1] });
    click("Start from Q1");

    expect(screen.getByLabelText("Period start")).toHaveValue("2026-10-01");
    expect(screen.getByLabelText("Period end")).toHaveValue("");
    expect(screen.getByLabelText("Reporting period name")).toHaveValue("");
    expect(screen.getByLabelText("Period notes")).toHaveValue("");
    expect(screen.getByLabelText("Adopted version")).toHaveValue(uuid(101));
    expect(screen.getByLabelText("Progress task 1")).toHaveValue(TASK);
    for (const [i, id] of ELEMENTS.entries()) {
      expect(screen.getByLabelText(`Progress element ${i + 1}`)).toHaveValue(id);
      expect(screen.getByLabelText(`Outstanding work ${i + 1}`)).toHaveValue(`Open ${i + 1}`);
      expect(screen.getByLabelText(`Issues ${i + 1}`)).toHaveValue(`Issue ${i + 1}`);
      for (const blank of ["Completed products", "Estimate as of", "Remaining hours", "Remaining cost", "What the estimate is based on"]) {
        expect(screen.getByLabelText(`${blank} ${i + 1}`)).toHaveValue("");
      }
    }
    expect(screen.queryByLabelText("Progress element 5")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("copied from Q1");
    expect(save).not.toHaveBeenCalled();

    type("Reporting period name", "Q2");
    type("Period end", "2026-12-31");
    click("Save reporting period");
    expect(screen.getByRole("alert")).toHaveTextContent("Add an estimate date to progress row 1.");
    expect(save).not.toHaveBeenCalled();

    for (const i of [1, 2, 3, 4]) type(`Estimate as of ${i}`, "2026-12-31");
    const command = await saved(save);
    expect(command).toMatchObject({ name: "Q2", startsOn: "2026-10-01", expectedVersion: 0, baselineId: uuid(101) });
    expect(command.periodId).not.toBe(q1.id);
    expect(command.progress[1]).toEqual({ elementId: ELEMENTS[1], taskId: null, asOf: "2026-12-31", completed: "", outstanding: "Open 2", issues: "Issue 2", remainingHours: null, remainingCost: null, estimateBasis: "" });
  });

  it("drops a withdrawn baseline and keeps the carried text until a new one is chosen", () => {
    open({ events: [adoption(uuid(101)), { id: "w", revision_id: uuid(101), kind: "withdraw_authority", payload: { targetEventId: `adopt-${uuid(101)}` } }, adoption(uuid(102))] });
    click("Start from Q1");
    expect(screen.getByLabelText("Adopted version")).toHaveValue("");
    expect(screen.getByLabelText("Outstanding work 2")).toHaveValue("Open 2");
    click("Save reporting period");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose an adopted baseline, or remove the progress rows.");

    // Revision 2 dropped element 1: that row asks for an element, the rest match again.
    type("Adopted version", uuid(102));
    expect(screen.getByLabelText("Progress element 1")).toHaveValue("");
    expect(screen.getByLabelText("Outstanding work 1")).toHaveValue("Open 1");
    expect(screen.getByLabelText("Progress element 2")).toHaveValue(ELEMENTS[1]);
    click("Save reporting period");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose an element for progress row 1.");
  });

  it("claims no copied text when the last period had none", () => {
    open({ periods: [{ ...q1, progress: q1.progress.map((row) => ({ ...row, outstanding: "", issues: "" })) }] });
    click("Start from Q1");
    expect(screen.getByLabelText("Progress element 4")).toHaveValue(ELEMENTS[3]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("offers nothing to start from before the first period is saved", () => {
    open({ periods: [] });
    expect(screen.queryByRole("button", { name: /^Start from/ })).not.toBeInTheDocument();
  });
});

describe("the source cutoff", () => {
  const draft: ReportingPeriod = { ...q1, state: "draft" };

  it("goes back exactly as stored when nobody edits it", async () => {
    const save = open({ periods: [draft] });
    fireEvent.click(screen.getByRole("button", { name: "Q1 · Draft" }));
    expect(screen.getByLabelText("Entries saved through (America/Denver)")).toHaveValue("2026-10-05T12:03");
    type("Period notes", "Edited");
    expect((await saved(save)).sourceCutoff).toBe(CUTOFF);
  });

  for (const [wall, instant] of [
    // Denver is UTC-6 on October 31 and UTC-7 from 2 a.m. November 1, 2026.
    ["2026-10-31T17:00", "2026-10-31T23:00:00.000Z"],
    ["2026-11-01T17:00", "2026-11-02T00:00:00.000Z"],
  ]) {
    it(`reads ${wall} in Denver as ${instant}`, async () => {
      const save = open({ periods: [draft] });
      fireEvent.click(screen.getByRole("button", { name: "Q1 · Draft" }));
      type("Entries saved through (America/Denver)", wall);
      expect((await saved(save)).sourceCutoff).toBe(instant);
    });
  }

  it("says the cutoff is on UTC when the workspace calendar could not be read", () => {
    open({ periods: [draft], calendar: null });
    fireEvent.click(screen.getByRole("button", { name: "Q1 · Draft" }));
    expect(screen.getByLabelText("Entries saved through (UTC, workspace calendar unavailable)")).toHaveValue("2026-10-05T18:03");
  });

  it("refuses an empty cutoff and forgets it when another period is opened", () => {
    const save = open({ periods: [draft] });
    fireEvent.click(screen.getByRole("button", { name: "Q1 · Draft" }));
    type("Entries saved through (America/Denver)", "");
    click("Save reporting period");
    expect(screen.getByRole("alert")).toHaveTextContent("Pick the date and time to include entries through.");
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Preview current budget position" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Q1 · Draft" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Entries saved through (America/Denver)")).toHaveValue("2026-10-05T12:03");
  });
});

describe("the cutoff of a period not saved yet", () => {
  const cost = (n: number, version: number, createdAt: string, over: object = {}) => ({
    id: uuid(700 + n * 10 + version), entry_id: uuid(600 + n), version, status: "approved", kind: "expense", source_key: `k${n}`, entry_date: "2026-08-10", staff_id: null, amount: "100.00", hours: null, created_at: createdAt,
    allocations: [{ element_id: ELEMENTS[0], task_id: null, deliverable_id: null, share: 10000, amount: "100.00", hours: null }], detail: { description: `Cost ${n}`, allocations: [] }, ...over,
  });
  const PROGRAM = { ...revision(1, ELEMENTS), content_json: {
    schemaVersion: 1, documentKind: "owp", agency: "Valley agency", responsibleAuthority: "Board", authorityBasis: "", periodStart: "2026-07-01", periodEnd: "2027-06-30", introduction: "", staffing: "", financialNotes: "", currency: "USD", priorBalance: null, priorBalanceBasis: "",
    elements: [{ id: ELEMENTS[0], source: null, code: "100", title: "Network", disposition: "new", decisionNote: "New", objective: "Count traffic", discussion: "", responsible: "", schedule: "", personMonths: null, budgetTreatment: "included", budgetTreatmentNote: "", tasks: [], products: [], budget: [], projectId: null }],
  } as unknown as WorkProgramDraft };
  const CUTOFF_BOX = "Entries saved through (America/Denver)";
  function start() { type("Adopted version", uuid(101)); type("Reporting period name", "Q1"); type("Period start", "2026-07-01"); type("Period end", "2026-09-30"); }

  it("takes entries saved after the form was opened, by the server's clock", async () => {
    // This computer runs an hour fast. A cutoff read from it would be refused as in the future.
    vi.useFakeTimers({ now: new Date("2026-10-05T19:00:00Z"), toFake: ["Date"] });
    const save = open({ periods: [], cutoff: "2026-10-05T18:00:00.000Z" });
    expect(screen.getByLabelText(CUTOFF_BOX)).toHaveValue("");
    start();
    vi.setSystemTime(new Date("2026-10-05T19:12:00Z"));
    expect((await saved(save)).sourceCutoff).toBe("2026-10-05T18:12:00.000Z");
    // Saving fixes it.
    await waitFor(() => expect(screen.getByLabelText(CUTOFF_BOX)).toHaveValue("2026-10-05T12:12"));
  });

  it("keeps counting from the last read that worked when a reload fails", async () => {
    vi.useFakeTimers({ now: new Date("2026-10-05T19:00:00Z"), toFake: ["Date"] });
    const save = open({ periods: [], cutoff: "2026-10-05T18:00:00.000Z" });
    start();
    vi.setSystemTime(new Date("2026-10-05T19:30:00Z"));
    // A failed reload withdraws the source pickers and keeps the old entries and their time.
    save.reload({ timeSources: undefined, spendSources: undefined });
    vi.setSystemTime(new Date("2026-10-05T19:31:00Z"));
    expect((await saved(save)).sourceCutoff).toBe("2026-10-05T18:31:00.000Z");
  });

  it("refuses a preview with the end before the start",()=>{
    open({periods:[],revisions:[PROGRAM]});
    start();
    type("Period end","2026-06-30");
    const preview=screen.getByRole("button",{name:"Preview current budget position"});
    expect(preview).toBeDisabled();
    expect(preview.nextElementSibling).toHaveTextContent("The end date cannot be before the start date.");
    fireEvent.click(preview);
    expect(document.querySelector("#budget-position")).not.toHaveTextContent("Cost$");
    type("Period end","2026-12-31");
    expect(preview).toBeEnabled();
    expect(screen.queryByText("The end date cannot be before the start date.")).toBeNull();
  });

  it("says a preview covers entries through the time they were read, not the time it was pressed", () => {
    vi.useFakeTimers({ now: new Date("2026-10-05T18:00:00Z"), toFake: ["Date"] });
    const through = () => screen.getByText(/^Version 1\. Entries saved through/).textContent;
    const actuals = [cost(1, 1, "2026-10-01T00:00:00Z")];
    const save = open({ periods: [], revisions: [PROGRAM], cutoff: "2026-10-05T18:00:00.000Z", actuals });
    start();
    vi.setSystemTime(new Date("2026-10-05T18:40:00Z"));
    click("Preview current budget position");
    expect(through()).toContain("12:00 PM MDT");
    // A time someone set after the read is no better known.
    type(CUTOFF_BOX, "2026-10-05T12:30");
    click("Preview current budget position");
    expect(through()).toContain("12:00 PM MDT");
    type(CUTOFF_BOX, "2026-10-05T11:30");
    click("Preview current budget position");
    expect(through()).toContain("11:30 AM MDT");
    click("Include entries saved until now");
    click("Preview current budget position");

    // Reading again finds a cost the preview could not have counted.
    save.reload({ cutoff: "2026-10-05T18:40:00.000Z", actuals: [...actuals, cost(2, 1, "2026-10-05T18:20:00Z")] });
    expect(screen.getByText("1 entry was saved or changed after this time. That is left out.")).toBeInTheDocument();
    click("Preview current budget position");
    expect(through()).toContain("12:40 PM MDT");
    expect(document.querySelector("#budget-position")).toHaveTextContent("Cost$200.00");
  });

  it("counts them in the preview, and leaves out what is after a cutoff someone set", () => {
    const money = () => document.querySelector("#budget-position")!.textContent!;
    open({ periods: [], revisions: [PROGRAM], cutoff: new Date().toISOString(), actuals: [
      cost(1, 1, "2026-10-01T00:00:00Z"), cost(2, 1, "2026-10-03T00:00:00Z"), cost(2, 2, "2026-10-04T00:00:00Z"),
      cost(3, 1, "2026-10-04T00:00:00Z", { entry_date: "2026-10-02" }), cost(1, 2, "2026-10-06T00:00:00Z", { entry_date: "2026-10-01" }),
    ] });
    start();
    click("Preview current budget position");
    expect(money()).toContain("Cost$100.00");
    // The figures are far below the button, so it goes to them, and again when they are already shown.
    const figures = () => screen.getByRole("heading", { name: "Budget position" });
    expect(figures()).toHaveFocus();
    screen.getByLabelText(CUTOFF_BOX).focus();
    click("Preview current budget position");
    expect(figures()).toHaveFocus();
    expect(money()).not.toContain("after this time");

    type(CUTOFF_BOX, "2026-10-01T18:00");
    expect(money()).not.toContain("Cost$");
    click("Preview current budget position");
    // Entry 2 is new and entry 1 changed. Entry 3 is dated after the period, so no cutoff would include it.
    expect(screen.getByText("2 entries were saved or changed after this time. Those are left out.")).toBeInTheDocument();

    click("Include entries saved until now");
    expect(money()).not.toContain("Cost$");
    expect(screen.getByLabelText(CUTOFF_BOX)).toHaveValue("");
    click("Preview current budget position");
    expect(money()).not.toContain("after this time");
  });
});
