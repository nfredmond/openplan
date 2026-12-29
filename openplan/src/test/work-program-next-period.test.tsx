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

function open({ periods = [q1], events = [adoption(uuid(101))], calendar = { timeZone: "America/Denver", source: "workspace_setting" } }: { periods?: ReportingPeriod[]; events?: { id: string; revision_id: string; kind: string; payload: { targetEventId?: string } }[]; calendar?: WorkspaceCalendar | null } = {}) {
  const save = vi.fn<(command: ManagementCommand) => Promise<boolean>>(async () => true);
  const data = { canManage: true, staff: [], actuals: [], reports: [], periods, events, revisions: [revision(1, ELEMENTS), revision(2, ELEMENTS.slice(1))] };
  render(<WorkProgramCalendar calendar={calendar}>
    <PeriodReporting programId={uuid(9)} data={data as never} save={save} disabled={false} />
  </WorkProgramCalendar>);
  return save;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function saved(save: ReturnType<typeof open>) {
  click("Save reporting period");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  return managementCommandSchema.parse(save.mock.calls[0][0]) as Extract<ManagementCommand, { kind: "period" }>;
}

afterEach(cleanup);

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
