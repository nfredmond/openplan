import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { ScenarioEntryComposer } from "@/components/scenarios/scenario-entry-composer";
import { ScenarioEntryRegistry } from "@/components/scenarios/scenario-entry-registry";

const bodies: Array<Record<string, unknown>> = [];
beforeEach(() => {
  bodies.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ success: true });
  }));
});

const SAVED = {
  lanes: null,
  speedMph: 25,
  customInternalKey: "abc",
  transitService: { serviceHours: 4, vendor: { code: "007", flags: [1, { a: null }] } },
  projectPackage: ["A", "B"],
  code: "0042",
  big: 1.5e21,
  note: "Two lanes\neach way",
  tripGenProgram: { lineItems: [{ rateKey: "hotel", quantity: 10, phase: 2 }, "odd"], peakHourNote: "x", avgTripLengthMiles: 5, comparisonBasis: "no_build_zero" },
};

function renderEntry(assumptions: Record<string, unknown>, options: { canWrite?: boolean; type?: string; run?: string | null } = {}) {
  render(
    <ScenarioEntryRegistry
      calendar={null}
      scenarioSetId="set"
      scenarioSetTitle="Set"
      planningQuestion={null}
      projectId="project"
      entries={[{
        id: "entry", entry_type: options.type ?? "baseline", label: "Today", summary: null, assumptions_json: assumptions,
        attached_run_id: options.run ?? null, status: "draft", sort_order: 0, updated_at: "2026-12-01T00:00:00Z",
        attachedRun: options.run ? { id: options.run, title: "Counts" } : null,
      }]}
      runs={[]}
      models={[]}
      baselineEntryId="entry"
      linkedReports={[]}
      canWrite={options.canWrite ?? true}
    />
  );
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save entry" }));

describe("the scenario entry form edits assumptions line by line", () => {
  it("changes only the line that was edited and keeps every other key and value as stored", async () => {
    renderEntry(SAVED);
    type("Lanes", "2");
    type("Transit service · Service hours", "6");
    save();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));

    const expected = { ...SAVED, lanes: 2, transitService: { ...SAVED.transitService, serviceHours: 6 } };
    expect(bodies[0].assumptions).toEqual(expected);
    expect(Object.keys(bodies[0].assumptions as object)).toEqual(Object.keys(SAVED));

    // The next save has nothing new to say about assumptions, so a colleague's change is left alone.
    type("Label", "Now");
    save();
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).not.toHaveProperty("assumptions");
  });

  it("keeps a code as text, blanks a cleared value and deletes a removed line", async () => {
    renderEntry(SAVED);
    type("Code", "0043");
    type("Speed (mph)", "");
    fireEvent.click(screen.getByRole("button", { name: "Remove Custom internal key" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Project package" }));
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    const { customInternalKey: _key, projectPackage: _list, ...rest } = SAVED;
    expect(bodies[0].assumptions).toEqual({ ...rest, code: "0043", speedMph: null });
  });

  it("saves a known name under its own key, any other name as typed, and refuses a repeat", async () => {
    renderEntry({ speedMph: 25 });
    const add = (name: string, value: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Add assumption" }));
      fireEvent.change(screen.getAllByLabelText("Name").at(-1)!, { target: { value: name } });
      fireEvent.change(screen.getAllByLabelText("Value").at(-1)!, { target: { value } });
    };
    add("base year", "2030");
    add("toll per mile", "0.25");
    add("speed (mph)", "30");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("speed (mph) is already listed. Change the value there.");
    expect(bodies).toEqual([]);

    // The typed text is still there. Removing the repeat lets the rest save.
    fireEvent.click(screen.getByRole("button", { name: "Remove speed (mph)" }));
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ speedMph: 25, baseYear: 2030, "Toll per mile": 0.25 });
  });

  it("edits a saved trip generation program without dropping what it does not show", async () => {
    renderEntry(SAVED);
    type("Quantity (rooms)", "12");
    save();
    // "odd" is not a land use, so the changed program could not run and is refused.
    expect(await screen.findByRole("alert")).toHaveTextContent(/Trip generation needs/);
    expect(bodies).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Land use 2" }));
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ ...SAVED, tripGenProgram: {
      ...SAVED.tripGenProgram, lineItems: [{ rateKey: "hotel", quantity: 12, phase: 2 }],
    } });
  });

  it("refuses a guided trip change the model could not use", async () => {
    const guided = { guidedProjectChange: { kind: "assigned_auto_trip_change_pct", autoTripChangePct: 5, basis: "staff report" } };
    renderEntry(guided);
    type("Assigned auto trip change (%)", "about 5");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a trip change from -90 to 200 percent");
    type("Assigned auto trip change (%)", "-3.5");
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ guidedProjectChange: { ...guided.guidedProjectChange, autoTripChangePct: -3.5 } });
  });

  it("adds a new entry with a land use the trip engine accepts", async () => {
    render(<ScenarioEntryComposer scenarioSetId="set" hasBaseline={false} runs={[]} />);
    type("Label", "Build");
    fireEvent.click(screen.getByRole("button", { name: "Add trip generation" }));
    type("Add a land use", "single_family_detached");
    fireEvent.change(within(screen.getByRole("group", { name: "Single-family detached home" })).getByLabelText(/^Quantity/), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Add scenario entry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/trip length above zero/);
    type("Average trip length (miles)", "6");
    type("Comparison basis", "no_build_zero");
    fireEvent.click(screen.getByRole("button", { name: "Add scenario entry" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ tripGenProgram: {
      lineItems: [{ rateKey: "single_family_detached", quantity: 40 }], avgTripLengthMiles: 6, comparisonBasis: "no_build_zero",
    } });
  });
});

describe("the entry card", () => {
  it("reads the same for a viewer as for a member, with a blank named and not counted", () => {
    const assumptions = { lanes: null, speedMph: 25, baseYear: 2030, "Toll per mile": 0.25, customInternalKey: "abc" };
    const text = (canWrite: boolean) => {
      renderEntry(assumptions, { canWrite });
      const card = screen.getByText("Recorded (4)").closest("details");
      const shown = card?.textContent;
      document.body.innerHTML = "";
      return shown;
    };
    const viewer = text(false);
    expect(viewer).toBe("Recorded (4)Base year 2030Speed (mph) 25Toll per mile 0.25Lanes Not recorded1 not listed");
    expect(text(true)).toBe(viewer);
  });

  it("asks for a baseline run only while there is none", () => {
    renderEntry({}, { run: "run" });
    expect(screen.queryByText(/Attach a run so alternatives/)).toBeNull();
    expect(screen.getByText("Evidence attached")).toBeInTheDocument();
    document.body.innerHTML = "";
    renderEntry({});
    expect(screen.getByText("Attach a run so alternatives can be compared with this baseline.")).toBeInTheDocument();
  });
});
