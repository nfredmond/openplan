import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { planningFields } from "@/lib/scenarios/comparison-source-context";
import { ScenarioEntryComposer } from "@/components/scenarios/scenario-entry-composer";
import { ScenarioEntryRegistry } from "@/components/scenarios/scenario-entry-registry";
import { ScenarioSetControls } from "@/components/scenarios/scenario-set-controls";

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

function renderEntry(assumptions: Record<string, unknown>, options: { canWrite?: boolean; type?: string; run?: string | null; modelRun?: string; models?: Array<{ id: string; title: string }> } = {}) {
  render(
    <ScenarioEntryRegistry
      calendar={null}
      scenarioSetId="set"
      scenarioSetTitle="Set"
      planningQuestion={null}
      projectId="project"
      entries={[{
        id: "entry", entry_type: options.type ?? "baseline", label: "Today", summary: null, assumptions_json: assumptions,
        attached_run_id: options.run ?? null, attached_model_run_id: options.modelRun, status: "draft", sort_order: 0, updated_at: "2026-12-01T00:00:00Z",
        attachedRun: options.run ? { id: options.run, title: "Counts" } : null,
      }]}
      runs={[]}
      models={options.models ?? []}
      baselineEntryId="entry"
      linkedReports={[]}
      canWrite={options.canWrite ?? true}
    />
  );
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
const add = (name: string, value: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Add assumption" }));
  fireEvent.change(screen.getAllByLabelText("Name").at(-1)!, { target: { value: name } });
  fireEvent.change(screen.getAllByLabelText("Value").at(-1)!, { target: { value } });
};

describe("a run launched from a scenario entry", () => {
  const models = [{ id: "model", title: "Travel model" }];
  const engine = (value: string) => fireEvent.change(screen.getByLabelText("Run engine"), { target: { value } });
  const launch = () => fireEvent.click(screen.getByRole("button", { name: "Launch managed run" }));

  it("promises an attached run only for the method that attaches one", () => {
    renderEntry({}, { models });
    expect(screen.getByText("A completed run is attached to this entry.")).toBeInTheDocument();
    engine("aequilibrae");
    expect(screen.getByText("The run is saved with the model, not attached to this entry.")).toBeInTheDocument();
  });

  it("does not start Trip Generation on an entry with no land uses", async () => {
    renderEntry({ lanes: 2 }, { models });
    engine("ite_trip_generation");
    launch();
    expect(screen.getByText(/Add trip generation land uses/)).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it.each([{}, SAVED.tripGenProgram, { ...SAVED.tripGenProgram, lineItems: [{ rateKey: "bad", quantity: 1 }] }])(
    "stops before submitting invalid saved land uses (%j)", (tripGenProgram) => {
      renderEntry({ tripGenProgram }, { models });
      engine("ite_trip_generation");
      launch();
      expect(bodies).toHaveLength(0);
      expect(screen.getByText(/trip generation land uses/i, { selector: "[role=alert]" })).toBeInTheDocument();
    }
  );

  it("requires a deliberate replacement and shows an unconfirmed attachment", async () => {
    renderEntry({}, { models, modelRun: "previous" });
    launch();
    await waitFor(() => expect(bodies[0]).toMatchObject({ attachToScenarioEntry: false }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Replace attached evidence/ }));
    vi.mocked(fetch).mockImplementationOnce(async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ attachedScenarioEntryId: null, notice: "Could not confirm the attachment." });
    });
    launch();
    expect(await screen.findByText("Could not confirm the attachment.")).toBeInTheDocument();
    expect(bodies[1]).toMatchObject({ attachToScenarioEntry: true, replaceAttachment: { kind: "model", id: "previous" } });
  });

  it("starts it on an entry that has them", async () => {
    renderEntry({ tripGenProgram: { ...SAVED.tripGenProgram, lineItems: [SAVED.tripGenProgram.lineItems[0]] } }, { models });
    engine("ite_trip_generation");
    launch();
    await waitFor(() => expect(bodies[0]).toMatchObject({ engineKey: "ite_trip_generation", scenarioEntryId: "entry", attachToScenarioEntry: false }));
  });
});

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
    add("base year", "2030");
    add("toll per mile", "0.25");
    add("speed (mph)", "30");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("speed (mph) is already listed. Change the value there.");
    expect(bodies).toEqual([]);

    // The typed text is still there. Removing the repeat lets the rest save.
    fireEvent.click(screen.getByRole("button", { name: "Remove speed (mph)" }));
    expect(screen.queryByRole("alert")).toBeNull();
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ speedMph: 25, baseYear: 2030, "Toll per mile": 0.25 });
  });

  it.each([
    "2045 population", "15-minute service", "on-street parking removed", "e-bike share", "e-bikes", "% low-income",
    "bike/ped share", "toll", "eBike", "VMT_2045", "toll_per_mile", "_draft",
  ])("lists a new name on the card after saving it: %s", async (name) => {
    renderEntry({});
    add(name, "3");
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    const { listed, other } = planningFields(bodies[0].assumptions as Record<string, unknown>);
    expect([...listed.values()].map(({ value }) => value)).toEqual(["3"]);
    expect(other.size).toBe(0);
  });

  it("refuses a second spelling of a saved name", async () => {
    renderEntry({ toll_per_mile: 1 });
    add("toll per mile", "2");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("toll per mile is already listed.");
    expect(bodies).toEqual([]);
  });

  it("keeps text a number would rewrite, such as a version", async () => {
    renderEntry({ networkVersion: null, sourceVersion: 2.1 });
    type("Network version", "3.0");
    type("Source version", "2.10");
    add("Data version", "2.10");
    add("Population", "12,500");
    add("Fare", "2.5");
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ networkVersion: "3.0", sourceVersion: "2.10", dataVersion: "2.10", population: 12500, fare: 2.5 });
  });

  it("removes a group with its last line and leaves a group saved empty alone", async () => {
    renderEntry({ transitService: { serviceHours: 4 }, housing: { units: {}, lots: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Remove Transit service · Service hours" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Housing · Lots" }));
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ housing: { units: {} } });
  });

  it("locks every field while a save runs, so nothing typed then is lost", async () => {
    let answer = (_response: Response) => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    const lockedWhileSaving = async (field: string, button: string) => {
      type(field, "2");
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(screen.getByLabelText(field)).toBeDisabled();
      answer(Response.json({ success: true }));
      await waitFor(() => expect(screen.getByLabelText(field)).toBeEnabled());
      document.body.innerHTML = "";
    };
    renderEntry({ lanes: 1 });
    await lockedWhileSaving("Lanes", "Save entry");
    render(<ScenarioSetControls scenarioSetId="set" title="Set" summary={null} planningQuestion={null} status="draft" />);
    await lockedWhileSaving("Title", "Save scenario set");
    render(<ScenarioEntryComposer scenarioSetId="set" hasBaseline={false} runs={[]} />);
    await lockedWhileSaving("Label", "Add scenario entry");
  });

  it("states both share limits", () => {
    renderEntry(SAVED);
    const hotel = within(screen.getByRole("group", { name: "Hotel" }));
    expect(hotel.getByLabelText(/Internal capture share.*0 to 1/)).toHaveAttribute("max", "1");
    expect(hotel.getByLabelText(/Pass-by share.*0 to 1/)).toHaveAttribute("max", "1");
  });

  it("marks the first invalid share on a changed trip program", () => {
    renderEntry({ tripGenProgram: { ...SAVED.tripGenProgram, lineItems: [SAVED.tripGenProgram.lineItems[0]] } });
    const share = screen.getByLabelText(/Pass-by share/);
    fireEvent.change(share, { target: { value: "1.5" } });
    fireEvent.submit(share.closest("form")!);
    expect(share).toHaveFocus();
    expect(share).toHaveAccessibleDescription("Enter a share from 0 to 1.");
    expect(bodies).toEqual([]);
  });

  it("groups thousands in a recorded value", () => {
    renderEntry({ population: 41200 });
    expect(screen.getByText("41,200")).toBeInTheDocument();
  });

  it("edits a saved trip generation program without dropping what it does not show", async () => {
    renderEntry(SAVED);
    type("Quantity (rooms)", "12");
    save();
    // "odd" is not a land use, so the changed program could not run and is refused.
    expect(await screen.findByRole("alert")).toHaveTextContent(/Remove this land use/);
    expect(within(screen.getByRole("group", { name: "Land use 2" })).getByLabelText("Quantity")).toHaveFocus();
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
    type("Assigned auto trip change (%)", "-3.50");
    save();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].assumptions).toEqual({ guidedProjectChange: { ...guided.guidedProjectChange, autoTripChangePct: -3.5 } });
  });

  it("adds a new entry with a land use the trip engine accepts", async () => {
    render(<ScenarioEntryComposer scenarioSetId="set" hasBaseline={false} runs={[]} />);
    type("Label", "Build");
    fireEvent.click(screen.getByRole("button", { name: "Add trip generation" }));
    const submitEntry = () => fireEvent.click(screen.getByRole("button", { name: "Add scenario entry" }));
    submitEntry();
    expect(screen.getByLabelText("Add a land use")).toHaveFocus();
    expect(screen.getByLabelText("Add a land use")).toHaveAccessibleDescription(/Add at least one land use/);
    type("Add a land use", "single_family_detached");
    expect(screen.queryByRole("group", { name: "Single-family detached home" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add land use" }));
    const quantity = within(screen.getByRole("group", { name: "Single-family detached home" })).getByLabelText(/^Quantity/);
    submitEntry();
    expect(quantity).toHaveFocus();
    expect(quantity).toHaveAccessibleDescription(/Enter a quantity/);
    fireEvent.change(quantity, { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Add scenario entry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/trip length above zero/);
    const length = screen.getByLabelText("Average trip length (miles)");
    expect(length).toHaveFocus();
    expect(length).toHaveAccessibleDescription(/trip length above zero/);
    type("Average trip length (miles)", "6");
    submitEntry();
    expect(screen.getByLabelText("Comparison basis")).toHaveFocus();
    expect(screen.getByLabelText("Comparison basis")).toHaveAccessibleDescription("Choose a comparison basis.");
    expect(bodies).toHaveLength(0);
    type("Comparison basis", "no_build_zero");
    fireEvent.click(screen.getByRole("button", { name: "Add scenario entry" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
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
