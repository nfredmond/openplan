import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RtpFinancialElementSection } from "@/app/(app)/rtp/[rtpCycleId]/_components/rtp-financial-element-section";
import {
  RtpPerformanceMeasureEditor,
  type RtpPerformanceMeasureRow,
} from "@/components/rtp/rtp-performance-measure-editor";
import {
  confirmDestructiveAction,
  confirmDialogText,
  declineConfirmation,
} from "./helpers/confirm-dialog";

/**
 * THE SCREEN SIDE OF "A MEASURED ZERO IS NOT A BLANK BOX".
 *
 * `rtp-performance-measures-route.test.ts` proves the ROUTE keeps the two
 * apart. Nothing proved the SCREEN did, and the screen has its own two ways of
 * losing a zero, neither of which any route test can see:
 *
 *   1. rendering — `value ? format(value) : "No baseline recorded"` prints
 *      "No baseline recorded" for an agency that measured zero pedestrian
 *      fatalities, which is the result it most wants to state;
 *   2. authoring — `Number(box)` on an empty box is `0`, so a planner who left
 *      the baseline blank sends a baseline of zero they never measured, and the
 *      route can only store faithfully what it was handed.
 *
 * So these assertions read what is on the screen and what was handed to
 * `fetch`, never a fixture echoed back.
 *
 * MUTATIONS RUN, with the failure each actually produced (verified by breaking
 * the component, running, and restoring — not predicted):
 *
 *   1. `formatMeasureValue`: `if (numeric === null) return null` ->
 *      `if (!numeric) return null`
 *      => "shows a measured zero as a number" and "shows a measured zero that
 *         arrived as a string" fail: unable to find text "0 per year".
 *   2. `buildMeasurePayload`: `baselineValue: baselineValue.value` ->
 *      `Number(draft.baselineValue)`
 *      => "sends an untouched baseline box as null, never as 0" fails:
 *         expected +0 to be null.
 *   3. `parseOptionalDecimal`: drop the `if (!trimmed) return {ok:true,
 *      value:null}` early return
 *      => same test fails: expected +0 to be null.
 *   5. `dataSource ? … : <warning>` -> `dataSource ? … : null`
 *      => "says out loud that a measure has no data source" fails.
 *   6. delete the sentence naming what a measure is from the empty state
 *      => "explains what a performance measure is when there are none" fails.
 *   7. delete the in-form banner from the CREATE form
 *      => four refusal tests fail with "Unable to find role=alert".
 *   8. delete the in-form banner from the EDIT form
 *      => ONLY "puts a refusal inside the edit form" fails.
 *      This test exists BECAUSE of an accidental mutation that deleted exactly
 *      this line and broke nothing: the two forms each render the banner, and a
 *      suite that only drives the create form leaves the other half unguarded.
 *   9. restore the pre-review display-order behaviour — `if (value !== null &&
 *      !Number.isInteger(value))` plus `sortOrder: value ?? 0`
 *      => "refuses an emptied display order" and "puts a refusal inside the
 *         edit form" fail: no alert, and the request goes out with 0.
 *      CORRECTION worth keeping: the first attempt at this mutation deleted the
 *      null branch but left `!Number.isInteger(value)` UNGUARDED, so null still
 *      produced a refusal ("must be a whole number") and every test passed. A
 *      mutation that does not reproduce the ORIGINAL code proves nothing about
 *      the change — it only proves the file is still self-consistent.
 */

const REFRESH = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: REFRESH, push: vi.fn() }) }));

const CYCLE_ID = "11111111-1111-4111-8111-111111111111";

function measure(overrides: Partial<RtpPerformanceMeasureRow> = {}): RtpPerformanceMeasureRow {
  return {
    id: "measure-1",
    label: "Traffic fatalities",
    unit: "per year",
    baselineValue: null,
    baselineYear: null,
    targetValue: null,
    targetYear: null,
    dataSource: "CCRS 2024",
    notes: null,
    sortOrder: 0,
    ...overrides,
  };
}

const fetchMock = vi.fn();

/** The JSON body of the single request the component made. */
function sentBody(): Record<string, unknown> {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ measure: {} }) });
  vi.stubGlobal("fetch", fetchMock);
});

describe("a measured zero survives the screen", () => {
  it("shows a measured zero as a number, not as 'no baseline recorded'", () => {
    render(
      <RtpPerformanceMeasureEditor
        rtpCycleId={CYCLE_ID}
        measures={[measure({ baselineValue: 0, baselineYear: 2024 })]}
        canWrite
      />
    );

    expect(screen.getByText("0 per year")).toBeInTheDocument();
    expect(screen.queryByText("No baseline recorded")).not.toBeInTheDocument();
  });

  it("shows a measured zero that arrived as a string", () => {
    // `NUMERIC(18,4)` can reach a page as `"0"`, and `typeof value === "number"`
    // would read that as "not measured".
    render(
      <RtpPerformanceMeasureEditor
        rtpCycleId={CYCLE_ID}
        measures={[measure({ baselineValue: "0", targetValue: "0.0000" })]}
        canWrite
      />
    );

    expect(screen.getAllByText("0 per year").length).toBe(2);
  });

  it("still says so when a baseline really is absent", () => {
    render(<RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[measure()]} canWrite />);

    expect(screen.getByText("No baseline recorded")).toBeInTheDocument();
    expect(screen.getByText("No target set")).toBeInTheDocument();
  });
});

describe("the distance from baseline to target", () => {
  it.each([
    ["percent", 11.5, 6, "The target is 5.5 percentage points below the baseline."],
    ["percent of lane miles in good condition", 60, 61, "The target is 1 percentage point above the baseline."],
    ["Mode share (%)", "4.0", "7.5", "The target is 3.5 percentage points above the baseline."],
    ["days above 90%", 12, 8, "The target is 4 days above 90% below the baseline."],
    ["per year", 9, 6, "The target is 3 per year below the baseline."],
  ])("describes a measure in %s", (unit, baselineValue, targetValue, sentence) => {
    render(
      <RtpPerformanceMeasureEditor
        rtpCycleId={CYCLE_ID}
        measures={[measure({ unit, baselineValue, targetValue })]}
        canWrite={false}
      />
    );

    expect(screen.getByText(sentence)).toBeInTheDocument();
  });
});

describe("authoring a measure", () => {
  function openCreateForm() {
    render(<RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[measure()]} canWrite />);
    fireEvent.click(screen.getByRole("button", { name: /Add performance measure/i }));
  }

  it("labels every box a planner has to fill in", () => {
    openCreateForm();

    for (const label of [
      /^Measure name$/,
      /^Unit/,
      /^Baseline value/,
      /^Baseline year/,
      /^Target value/,
      /^Target year/,
      /^Data source/,
      /^Notes/,
      /^Display order/,
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it("sends an untouched baseline box as null, never as 0", async () => {
    openCreateForm();

    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "Bridges in poor condition" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = sentBody();
    // `Number("")` is 0. A 0 here is an agency publishing a baseline it never
    // measured, and the route would store it faithfully.
    expect(body.baselineValue).toBeNull();
    expect(body.targetValue).toBeNull();
    expect(body.baselineYear).toBeNull();
    expect(body.targetYear).toBeNull();
  });

  it("sends a typed zero as zero", async () => {
    openCreateForm();

    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "Pedestrian fatalities" } });
    fireEvent.change(screen.getByLabelText(/^Baseline value/), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody().baselineValue).toBe("0");
  });

  it("asks for no key", async () => {
    openCreateForm();
    expect(screen.queryByLabelText(/key/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Key")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "Bridges" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody()).not.toHaveProperty("measureKey");
  });

  it("refuses a target year before the baseline year and keeps what was typed", async () => {
    openCreateForm();
    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "Bridges" } });
    fireEvent.change(screen.getByLabelText(/^Baseline year/), { target: { value: "2030" } });
    fireEvent.change(screen.getByLabelText(/^Target year/), { target: { value: "2025" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The target year cannot come before the baseline year.");
    expect(screen.getByLabelText(/^Target year/)).toHaveValue(2025);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts the refusal inside the form the planner just submitted", async () => {
    // A plan with a dozen measures puts the form far below the section
    // heading. A banner pinned to the top is then a refusal a sighted planner
    // never sees — the Save button appears to do nothing at all.
    openCreateForm();

    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "Bridges" } });
    fireEvent.change(screen.getByLabelText(/^Baseline year/), { target: { value: "1492" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.closest("form")).not.toBeNull();
    // One alert, so a screen reader announces the refusal once.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("refuses an emptied display order rather than silently sending 0", async () => {
    // The route's own rule for `sort_order`: a blank box is a caller mistake,
    // not an "unset". Reading it as 0 would move an edited measure to the top
    // of the plan's list without anyone choosing that.
    openCreateForm();

    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "Annual transit boardings" } });
    fireEvent.change(screen.getByLabelText(/^Display order/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/display order/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the box a refusal is about", async () => {
    openCreateForm();

    fireEvent.change(screen.getByLabelText(/^Measure name$/), { target: { value: "VMT per capita" } });
    fireEvent.change(screen.getByLabelText(/^Baseline year/), { target: { value: "1492" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add measure$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/baseline year/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("correcting an existing measure", () => {
  function openEditForm() {
    render(
      <RtpPerformanceMeasureEditor
        rtpCycleId={CYCLE_ID}
        measures={[measure({ baselineValue: 0, baselineYear: 2024 })]}
        canWrite
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /Edit Traffic fatalities/i }));
  }

  it("sends the correction as a PATCH naming the measure, and leaves its zero alone", async () => {
    openEditForm();

    fireEvent.change(screen.getByLabelText(/^Data source/), { target: { value: "CCRS 2025" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save measure$/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("PATCH");
    // The form was seeded from a measured zero; saving an unrelated edit must
    // not touch it, so only the edited field is named.
    expect(sentBody()).toEqual({ measureId: "measure-1", dataSource: "CCRS 2025" });
  });

  it("puts a refusal inside the edit form, not only above the list", async () => {
    // Found by an accidental mutation: the create form and the edit form each
    // render this banner, and a test that only drives the create form leaves
    // the other half free to lose it.
    openEditForm();

    fireEvent.change(screen.getByLabelText(/^Display order/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save measure$/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.closest("form")).not.toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("where the keyboard goes", () => {
  const list = () => render(<RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[measure(), measure({ id: "measure-2", label: "Trips" })]} canWrite />);

  it("moves into the form, comes back on Escape, and says Saved. beside the button after a save", async () => {
    list();
    fireEvent.click(screen.getByRole("button", { name: /Edit Trips/i }));
    expect(screen.getByLabelText(/^Measure name$/)).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText(/^Measure name$/), { key: "Escape" });
    expect(screen.getByRole("button", { name: /Edit Trips/i })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: /Edit Trips/i }));
    fireEvent.change(screen.getByLabelText(/^Unit/), { target: { value: "per day" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save measure$/i }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(screen.getByRole("button", { name: /Edit Trips/i })).toHaveFocus();
  });

  it("moves to the list heading when a measure is removed", async () => {
    list();
    fireEvent.click(screen.getByRole("button", { name: /Remove Trips/i }));
    await confirmDestructiveAction("Remove this measure");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Performance measures" })).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("Removed.");
  });

  it("stays on the list heading when the removed measure's form was open", async () => {
    list();
    fireEvent.click(screen.getByRole("button", { name: /Edit Trips/i }));
    fireEvent.click(screen.getByRole("button", { name: /Remove Trips/i }));
    await confirmDestructiveAction("Remove this measure");
    expect(await screen.findByText("Removed.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Measure name$/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Performance measures" })).toHaveFocus();
  });

  it.each([/Edit Trips/i, /Add performance measure/i])("keeps typed notes on Escape after %s", (open) => {
    list();
    fireEvent.click(screen.getByRole("button", { name: open }));
    const notes = screen.getByLabelText(/^Notes/);
    fireEvent.change(notes, { target: { value: "Counted in May." } });
    fireEvent.keyDown(notes, { key: "Escape" });
    expect(screen.getByLabelText(/^Notes/)).toHaveValue("Counted in May.");
  });
});

describe("what the row says about its own evidence", () => {
  it("says out loud that a measure has no data source", () => {
    render(
      <RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[measure({ dataSource: null })]} canWrite />
    );

    expect(screen.getByText("No data source listed. Name a source before relying on this measure as evidence.")).toBeInTheDocument();
  });

  it("explains what a performance measure is when there are none", () => {
    render(<RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[]} canWrite />);

    expect(screen.getByText(/No performance measures yet/i)).toBeInTheDocument();
    // An empty state that only says "none" leaves a planner with nothing to do.
    expect(screen.getByText(/where both numbers come from/i)).toBeInTheDocument();
  });

  it("offers a reader no way to author anything", () => {
    render(<RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[measure()]} canWrite={false} />);

    expect(screen.queryByRole("button", { name: /Add performance measure/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/i })).not.toBeInTheDocument();
  });

  /**
   * FOUND BY MUTATION. Making the editor ignore the planner's answer entirely
   * changed no test in this file: the removal path had only ever been driven
   * with "yes". A measure removed by accident takes its baseline, its target and
   * its data source with it, and there is no undo.
   */
  it("names the measure in the question, and removes nothing when declined", async () => {
    render(
      <RtpPerformanceMeasureEditor rtpCycleId={CYCLE_ID} measures={[measure()]} canWrite />
    );
    fireEvent.click(screen.getByRole("button", { name: /Remove/i }));

    const copy = await confirmDialogText();
    expect(copy).toContain("Traffic fatalities");
    expect(copy).toMatch(/baseline, target, and data source are deleted with it/i);

    await declineConfirmation();
    expect(fetchMock).not.toHaveBeenCalled();

    // And the same button, answered yes, does send the DELETE — so the test
    // above is measuring the answer rather than a broken button.
    fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
    await confirmDestructiveAction("Remove this measure");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][1].method)).toBe("DELETE");
  });
});

describe("performance results", () => {
  const stamp = "2026-01-01T00:00:00.123456+00:00";
  const entry = { id: "result1", measure_id: "measure-1", measure_label: "Time", measure_key: "key", label: "Travel",
    rtp_cycle_id: CYCLE_ID, recorded_at: stamp, own_plan: false, plan_title: "Prior plan", source: "Survey", yr: 2021,
    value: "0", unit: "minutes", unit_differs: false, difference: "-0.0001", target_year: 2030, target_value: "0.0001",
    withdrawn: false, corrects: null, reason: null, note: "Sample" };
  const results = { workspaceId: "workspace", userId: "member", calendar: null, planUpdatedAt: stamp, rows: [entry] };
  const props = { rtpCycleId: CYCLE_ID, canWrite: true, measures: [measure({ updatedAt: stamp })], results };
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("shows viewers the history and gaps but no controls, and distinguishes a missing read", () => {
    const { rerender } = render(<RtpPerformanceMeasureEditor {...props} canWrite={false} results={{ ...results,
      rows: [entry, { ...entry, id: "result2", yr: 2023, unit_differs: true }] }} />);
    expect(screen.getByText("No result")).toBeVisible();
    expect(screen.getByText("Unit differs")).toBeVisible();
    expect(screen.getByText("-0.0001")).toBeVisible();
    expect(screen.getByText("Result history")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<RtpPerformanceMeasureEditor {...props} results={{ ...results, rows: null }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No results recorded")).toBeNull();
    expect(screen.queryByText("Add result")).toBeNull();
  });

  it("tells a withdrawn year from a missing one and from a measure with nothing entered", () => {
    const withdraw = (id: string, yr: number) => [{ ...entry, id, yr }, { ...entry, id: id + "-out", yr, corrects: id, withdrawn: true, reason: "Duplicate" }];
    const show = (rows: typeof entry[]) => <RtpPerformanceMeasureEditor {...props} canWrite={false} results={{ ...results, rows: rows as never }} />;
    const years = () => within(screen.getByRole("region", { name: "Performance results" })).getAllByRole("row").slice(1).map((row) => row.textContent);
    // 2021 was withdrawn and entered again. 2023 was withdrawn twice.
    const { rerender } = render(show([...withdraw("a", 2021), { ...entry, id: "again" }, ...withdraw("b", 2023), ...withdraw("c", 2023)] as never));
    expect(years()).toEqual([expect.stringMatching(/^20210 minutes/), "2022No result", "2023Withdrawn"]);
    rerender(show(withdraw("a", 2021) as never));
    expect(years()).toEqual(["2021Withdrawn"]);
    expect(screen.queryByText("No results recorded")).toBeNull();
  });

  it("groups thousands without losing a digit, names a result entered before its target, and splits only the source", () => {
    render(<RtpPerformanceMeasureEditor {...props} canWrite={false} results={{ ...results, rows: [
      { ...entry, value: "-99999999999999.9999", target_value: "1234567.5", difference: "-100000001234567.4999" },
      { ...entry, id: "early", yr: 2022, value: "123.4567", target_value: null, target_year: null, difference: null }] as never }} />);
    const table = within(screen.getByRole("region", { name: "Performance results" }));
    expect(table.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "-99,999,999,999,999.9999 minutes", "1,234,567.5 minutes (2030)", "-100,000,001,234,567.4999", expect.stringContaining("Survey"),
      "123.4567 minutes", "None", "Not compared", expect.stringContaining("Survey")]);
    expect(table.getByRole("columnheader", { name: "Target when recorded" })).toBeInTheDocument();
    expect(table.getByRole("table")).toHaveClass("[overflow-wrap:normal]");
    expect(table.getAllByRole("cell").map((cell) => cell.className.includes("overflow-wrap:anywhere")))
      .toEqual([false, false, false, true, false, false, false, true]);
  });

  it("keeps the unsent draft when retrying a different tab's result", async () => {
    const { rerender } = render(<RtpPerformanceMeasureEditor {...props} />);
    click("Add result");
    change("Year", "2024"); change(/^Result per year/, "0.0001"); change("Source", "Log"); change("Note", "Keep this");
    const earlier = { measureId: "measure-1", requestId: "other", result: { year: "2023", value: "8", source: "Survey" } };
    localStorage.setItem("plan-result:member:" + CYCLE_ID + ":measure-1", JSON.stringify(earlier));
    click("Save result");
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect.soft(screen.getByRole("alert")).toHaveTextContent("2023");
    fireEvent.click(retry);
    await waitFor(() => expect(REFRESH).toHaveBeenCalled());
    expect(sentBody()).toEqual(earlier);
    rerender(<RtpPerformanceMeasureEditor {...props} results={{ ...results, rows: null }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByRole("button", { name: "Save result" })).toBeNull();
    rerender(<RtpPerformanceMeasureEditor {...props} />);
    expect(screen.getByLabelText("Year")).toHaveValue("2024");
    expect(screen.getByLabelText(/^Result per year/)).toHaveValue("0.0001");
    expect(screen.getByLabelText("Source")).toHaveValue("Log");
    expect(screen.getByLabelText("Note")).toHaveValue("Keep this");
    click("Save result");
    await screen.findByText("Result saved.");
    expect(screen.queryByLabelText("Year")).toBeNull();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).result).toMatchObject({ year: "2024", value: "0.0001", source: "Log", note: "Keep this" });
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.removeItem("plan-result:member:" + CYCLE_ID + ":measure-1");
  });

  it("keeps the tab draft across a failed parent read, another retry and a full remount", async () => {
    const key = "plan-result:member:" + CYCLE_ID + ":measure-1";
    const first = { measureId: "measure-1", requestId: "first", result: { year: "2023" } };
    const second = { ...first, requestId: "second", result: { year: "2025" } };
    const section = (failed = false) => <RtpFinancialElementSection {...props} measuresReadFailed={failed}
      plan={{ horizon_start_year: 2020, horizon_end_year: 2040 }} projects={[]} bands={[]} lines={[]}
      readFailed={false} lineTranscriptions={{}} measureTranscriptions={{}} />;
    const view = render(section());
    click("Add result");
    change("Year", "2024"); change(/^Result per year/, "0.0001"); change("Source", "Log"); change("Note", "Keep this");
    localStorage.setItem(key, JSON.stringify(first));
    click("Save result");
    await screen.findByRole("button", { name: "Retry" });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockImplementationOnce(async () => {
      localStorage.setItem(key, JSON.stringify(second));
      return { ok: true, json: async () => ({}) };
    });
    click("Retry");
    await waitFor(() => expect(REFRESH).toHaveBeenCalled());
    expect(sentBody()).toEqual(first);
    view.rerender(section(true));
    expect(screen.getByText("Performance measures unavailable")).toBeVisible();
    expect(screen.queryByLabelText("Year")).toBeNull();
    view.rerender(section());
    expect(screen.getByLabelText("Year")).toHaveValue("2024");
    view.unmount();
    const reloaded = render(section());
    expect(screen.getByText("Result for 2025")).toBeVisible();
    click("Retry");
    await waitFor(() => expect(REFRESH).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(second);
    expect(screen.getByLabelText("Year")).toHaveValue("2024");
    expect(screen.getByLabelText(/^Result per year/)).toHaveValue("0.0001");
    expect(screen.getByLabelText("Source")).toHaveValue("Log");
    expect(screen.getByLabelText("Note")).toHaveValue("Keep this");
    click("Save result");
    await screen.findByText("Result saved.");
    reloaded.unmount();
    render(section());
    expect(screen.queryByLabelText("Year")).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("restores only the original correction and revision in the same tab and scope", async () => {
    const view = render(<RtpPerformanceMeasureEditor {...props} />);
    click("Correct");
    change("Reason", "Counted twice"); change("Result minutes", "-0.125");
    view.unmount();
    expect(localStorage.getItem("plan-result:member:" + CYCLE_ID + ":measure-1")).toBeNull();
    const saved = window.sessionStorage;
    const tab = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => tab.get(key) ?? null });
    const other = render(<RtpPerformanceMeasureEditor {...props} />);
    expect(screen.queryByLabelText("Reason")).toBeNull();
    other.unmount();
    vi.stubGlobal("sessionStorage", saved);
    for (const different of [
      { results: { ...results, workspaceId: "another" } }, { results: { ...results, userId: "another" } },
      { rtpCycleId: "another" }, { measures: [measure({ id: "another", updatedAt: stamp })] }, { canWrite: false },
    ]) {
      const elsewhere = render(<RtpPerformanceMeasureEditor {...props} {...different} />);
      expect(screen.queryByLabelText("Reason")).toBeNull();
      elsewhere.unmount();
    }
    render(<RtpPerformanceMeasureEditor {...props} measures={[measure({ updatedAt: "later" })]}
      results={{ ...results, planUpdatedAt: "later", rows: [{ ...entry, id: "newer", unit: "days" }] }} />);
    expect(screen.getByLabelText("Result minutes")).toHaveValue("-0.125");
    expect(screen.getByLabelText("Reason")).toHaveValue("Counted twice");
    click("Save result");
    await screen.findByText("Result saved.");
    expect(sentBody().result).toMatchObject({ corrects: entry.id, reason: "Counted twice", updatedAt: stamp, planUpdatedAt: stamp });
  });

  it("keeps a lost save and its fields through reload until its own retry succeeds", async () => {
    const view = render(<RtpPerformanceMeasureEditor {...props} />);
    click("Add result");
    change("Year", "2024"); change(/^Result per year/, "0"); change("Source", "Log");
    fetchMock.mockRejectedValueOnce(new Error("Lost response"));
    click("Save result");
    await screen.findByRole("button", { name: "Retry" });
    view.unmount();
    const retry = render(<RtpPerformanceMeasureEditor {...props} />);
    expect(screen.getByLabelText("Source")).toHaveValue("Log");
    click("Retry");
    await screen.findByText("Result saved.");
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
    retry.unmount();
    render(<RtpPerformanceMeasureEditor {...props} />);
    expect(screen.queryByLabelText("Source")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("restores a withdrawal until cancelled and leaves no draft on the next load", () => {
    const view = render(<RtpPerformanceMeasureEditor {...props} />);
    click("Withdraw"); change("Reason", "Wrong year");
    view.unmount();
    const restored = render(<RtpPerformanceMeasureEditor {...props} />);
    expect(screen.getByLabelText("Reason")).toHaveValue("Wrong year");
    expect(screen.getByRole("button", { name: "Withdraw result" })).toBeVisible();
    click("Cancel");
    restored.unmount();
    render(<RtpPerformanceMeasureEditor {...props} />);
    expect(screen.queryByLabelText("Reason")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("offers a newer pending request left by another tab during a retry", async () => {
    const key = "plan-result:member:" + CYCLE_ID + ":measure-1";
    const earlier = { measureId: "measure-1", requestId: "first", result: { year: "2023" } };
    const newer = { ...earlier, requestId: "second", result: { year: "2025" } };
    localStorage.setItem(key, JSON.stringify(earlier));
    try {
      const { rerender } = render(<RtpPerformanceMeasureEditor {...props} />);
      fetchMock.mockImplementationOnce(async () => {
        localStorage.setItem(key, JSON.stringify(newer));
        return { ok: true, json: async () => ({}) };
      });
      click("Retry");
      await waitFor(() => expect(REFRESH).toHaveBeenCalled());
      expect(sentBody()).toEqual(earlier);
      expect(screen.queryByRole("alert")).toHaveTextContent("2025");
      rerender(<RtpPerformanceMeasureEditor {...props} results={{ ...results, rows: null }} />);
      rerender(<RtpPerformanceMeasureEditor {...props} />);
      click("Retry");
      await waitFor(() => expect(REFRESH).toHaveBeenCalledTimes(2));
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(newer);
      expect(localStorage.getItem(key)).toBeNull();
    } finally { localStorage.removeItem(key); }
  });

  it("keeps four decimal places in the target, direction, edit box and save", async () => {
    render(<RtpPerformanceMeasureEditor {...props} measures={[measure({ baselineValue: "90000000000000", targetValue: "90000000000000.0001" })]} />);
    expect(screen.getByText(/90,000,000,000,000\.0001/)).toBeVisible();
    expect(screen.getByText(/0\.0001 per year above/)).toBeVisible();
    click("Edit Traffic fatalities");
    expect(screen.getByLabelText(/^Target value/)).toHaveValue("90000000000000.0001");
    change(/^Target value/, "99999999999999.9999");
    click("Save measure");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody()).toEqual({ measureId: "measure-1", targetValue: "99999999999999.9999" });
  });

  it("keeps a refused entry and retries the same exact decimal and request after a lost answer", async () => {
    render(<RtpPerformanceMeasureEditor {...props} results={{ ...results, rows: [] }} />);
    expect(screen.getByText("No results recorded")).toBeVisible();
    click("Add result");
    change("Year", "2024"); change(/^Result per year/, "99999999999999.9999"); change("Source", "Log");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Reload and check." }) });
    click("Save result");
    expect(await screen.findByRole("alert")).toHaveTextContent("Reload and check.");
    expect(screen.getByLabelText("Source")).toHaveValue("Log");
    fetchMock.mockRejectedValueOnce(new Error("Lost response"));
    click("Save result");
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Result saved.");
    expect(fetchMock.mock.calls[2][1].body).toBe(fetchMock.mock.calls[1][1].body);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).result).toMatchObject({ value: "99999999999999.9999", updatedAt: stamp, planUpdatedAt: stamp });
  });

  it("corrects a zero in its original unit and requires confirmation before withdrawal", async () => {
    render(<RtpPerformanceMeasureEditor {...props} />);
    click("Correct");
    expect(screen.getByLabelText("Result minutes")).toHaveValue("0");
    change("Reason", "Typo"); change("Result minutes", "-1.1234"); click("Save result");
    await screen.findByText("Result saved.");
    expect(sentBody().result).toMatchObject({ corrects: entry.id, reason: "Typo", value: "-1.1234" });
    fetchMock.mockClear();
    click("Withdraw"); change("Reason", "Duplicate"); click("Withdraw result");
    expect(fetchMock).not.toHaveBeenCalled();
    await confirmDestructiveAction();
    await screen.findByText("Result saved.");
    expect(sentBody().result).toEqual({ corrects: entry.id, reason: "Duplicate", withdrawn: true, updatedAt: stamp, planUpdatedAt: stamp });
  });

  it("lets the planner choose an earlier series when adding a measure", async () => {
    render(<RtpPerformanceMeasureEditor {...props} measures={[]} results={{ ...results, rows: [{ ...entry, measure_id: null }] }} />);
    click("Add performance measure");
    change(/^Earlier results/, entry.id);
    expect(screen.getByLabelText("Measure name")).toHaveValue("Time");
    click("Add measure");
    await waitFor(() => expect(REFRESH).toHaveBeenCalled());
    expect(sentBody()).toMatchObject({ continueResultId: entry.id, unit: "minutes", label: "Time" });
  });
});
