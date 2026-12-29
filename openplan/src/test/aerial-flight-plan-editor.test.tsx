import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  altitudeAglForGsdCmPerPx,
  getCamera,
  hashFlightPlanParams,
} from "@/lib/aerial/camera-registry";
import { FLIGHT_SNAPSHOT_SCHEMA_VERSION } from "@/lib/aerial/flight-exports";

/**
 * The flight-plan editor:
 *  1. requires an AOI and says so (no form, no fetch without one);
 *  2. shows the DERIVED half of the vertical profile live, and the number is
 *     the registry's own math — asserted for two cameras and two GSDs so a
 *     hardcoded display value cannot pass (a wiring test must vary the binding);
 *  3. round-trips a save: the PUT body carries exactly the typed values plus
 *     the generated snapshot, and exports unlock when the saved fingerprint
 *     matches the current settings;
 *  4. fires the stale warning the moment a parameter drifts from the saved
 *     snapshot's fingerprint, and locks exports again.
 */

const mapboxMocks = vi.hoisted(() => {
  const Map = vi.fn(function MockMap() {
    return {
      addControl: vi.fn(),
      on: vi.fn(),
      getSource: vi.fn(() => null),
      remove: vi.fn(),
    };
  });
  return { Map, NavigationControl: vi.fn() };
});

vi.mock("mapbox-gl", () => ({
  default: {
    Map: mapboxMocks.Map,
    NavigationControl: mapboxMocks.NavigationControl,
    accessToken: "",
  },
  Map: mapboxMocks.Map,
  NavigationControl: mapboxMocks.NavigationControl,
}));

// The area editor needs a live map. These tests only need its one hand-off.
vi.mock("@/components/aerial/mission-aoi-editor", () => ({
  MissionAoiEditor: ({ onApply }: { onApply: (area: unknown) => void }) => (
    <button type="button" onClick={() => onApply({ type: "Polygon", coordinates: [[[1, 2], [2, 2], [2, 3], [1, 2]]] })}>
      Use this boundary
    </button>
  ),
}));

import { FlightPlanEditor } from "@/components/aerial/flight-plan-editor";
import { mayHaveUnsavedWork } from "@/lib/ui/unsaved-work";

const MISSION_ID = "22222222-2222-4222-8222-222222222222";

// A 400 × 300 m rectangle at 45°N — same construction as the survey-grid
// suite's hand-derived fixture, so generation is known to succeed.
const LAT0 = 45;
const LON0 = 10;
const M_PER_DEG_LAT = 111_132;
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((LAT0 * Math.PI) / 180);

function pt(xM: number, yM: number): [number, number] {
  return [LON0 + xM / M_PER_DEG_LON, LAT0 + yM / M_PER_DEG_LAT];
}

const RING: [number, number][] = [pt(-200, -150), pt(200, -150), pt(200, 150), pt(-200, 150)];
const AOI = { type: "Polygon", coordinates: [[...RING, RING[0]]] };

type FetchCall = { url: string; init?: RequestInit };

let fetchCalls: FetchCall[] = [];
let putResponder: ((body: Record<string, unknown>) => unknown) | null = null;

beforeEach(() => {
  fetchCalls = [];
  putResponder = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, init });
      if (!init || init.method === undefined || init.method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ flightPlan: null }),
        } as unknown as Response;
      }
      if (init.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        const payload = putResponder ? putResponder(body) : { flightPlan: null };
        return { ok: true, status: 200, json: async () => payload } as unknown as Response;
      }
      throw new Error(`Unexpected fetch: ${init.method} ${url}`);
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function typeInto(label: RegExp | string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("FlightPlanEditor", () => {
  it("requires an AOI: says so plainly and loads nothing", () => {
    render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={null} canEdit={true} />);
    expect(screen.getByText(/Mission area required/i)).toBeInTheDocument();
    expect(screen.getByText(/Choose Draw area above/)).toBeInTheDocument();
    expect(screen.queryByText(/Generate flight lines/)).not.toBeInTheDocument();
    expect(fetchCalls).toHaveLength(0);
  });

  it("derives the altitude from the GSD live, per camera — the registry's math, binding varied", async () => {
    render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit={true} />);
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0));

    typeInto(/Target ground resolution/, "2");
    const generic = getCamera("generic-1-inch-20mp")!;
    const expectedGeneric = altitudeAglForGsdCmPerPx(generic, 2).toFixed(2);
    expect(screen.getByTestId("derived-altitude").textContent).toContain(
      `Derived altitude: ${expectedGeneric} m`
    );

    // Vary BOTH bindings: a different camera and a different GSD must each
    // move the displayed number to the lib's answer for that combination.
    fireEvent.change(screen.getByLabelText("Camera"), {
      target: { value: "dji-mavic-3-enterprise-wide" },
    });
    const mavic = getCamera("dji-mavic-3-enterprise-wide")!;
    const expectedMavic = altitudeAglForGsdCmPerPx(mavic, 2).toFixed(2);
    expect(expectedMavic).not.toBe(expectedGeneric); // fixture sanity: the variation varies
    expect(screen.getByTestId("derived-altitude").textContent).toContain(
      `Derived altitude: ${expectedMavic} m`
    );

    typeInto(/Target ground resolution/, "3");
    const expectedMavic3 = altitudeAglForGsdCmPerPx(mavic, 3).toFixed(2);
    expect(screen.getByTestId("derived-altitude").textContent).toContain(
      `Derived altitude: ${expectedMavic3} m`
    );
  });

  it("saves the typed plan with the generated snapshot, unlocks exports, then flags staleness on a drift", async () => {
    // The fingerprint of exactly the values this test types, computed with
    // the same function the route uses.
    const expectedHash = hashFlightPlanParams({
      aoiGeojson: AOI,
      cameraKey: "generic-1-inch-20mp",
      targetGsdCmPerPx: 3,
      altitudeAglM: null,
      frontOverlapPct: 80,
      sideOverlapPct: 70,
      speedMS: 8,
      gimbalPitchDeg: -90,
      crossGrid: false,
      boundaryMarginM: 20,
      corridorWidthM: null,
    });

    putResponder = (body) => ({
      flightPlan: {
        camera_key: body.cameraKey,
        target_gsd_cm_per_px: String(body.targetGsdCmPerPx),
        altitude_agl_m: null,
        front_overlap_pct: String(body.frontOverlapPct),
        side_overlap_pct: String(body.sideOverlapPct),
        speed_m_s: String(body.speedMS),
        gimbal_pitch_deg: String(body.gimbalPitchDeg),
        cross_grid: body.crossGrid,
        boundary_margin_m: String(body.boundaryMarginM),
        corridor_width_m: null,
        crew_pilot_name: null,
        rth_altitude_m: body.rthAltitudeM ? String(body.rthAltitudeM) : null,
        notes: null,
        generated_plan: body.generatedPlan ?? null,
        generated_with: body.generatedPlan ? expectedHash : null,
      },
      generatedPlanStale: false,
    });

    render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit={true} />);
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0));

    typeInto(/Target ground resolution/, "3");
    typeInto(/Front overlap/, "80");
    typeInto(/Side overlap/, "70");
    typeInto(/Ground speed/, "8");
    typeInto(/Boundary margin/, "20");
    typeInto(/Usable flight minutes/, "20");

    // Exports are locked before anything is saved.
    expect(screen.getByText(/Exports unlock once a generated flight plan is saved/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Generate flight lines" }));
    await waitFor(() => expect(screen.getByText(/Generated grid/)).toBeInTheDocument());
    // Assumptions are on screen, not buried: the no-regulatory-ceiling
    // disclosure is the one that must never disappear.
    expect(screen.getByText(/no regulatory ceiling/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save flight plan" }));
    await waitFor(() => expect(screen.getByText(/Flight plan and generated grid saved/)).toBeInTheDocument());

    // The PUT body carries exactly the typed values plus the snapshot.
    const put = fetchCalls.find((call) => call.init?.method === "PUT");
    expect(put).toBeDefined();
    expect(put!.url).toBe(`/api/aerial/missions/${MISSION_ID}/flight-plan`);
    const body = JSON.parse(String(put!.init!.body)) as Record<string, unknown>;
    expect(body.cameraKey).toBe("generic-1-inch-20mp");
    expect(body.targetGsdCmPerPx).toBe(3);
    expect(body.altitudeAglM).toBeUndefined(); // the derived half is never sent as authored
    expect(body.frontOverlapPct).toBe(80);
    expect(body.sideOverlapPct).toBe(70);
    expect(body.speedMS).toBe(8);
    expect(body.gimbalPitchDeg).toBe(-90);
    expect(body.boundaryMarginM).toBe(20);
    const generatedPlan = body.generatedPlan as Record<string, unknown>;
    expect(generatedPlan.paramsHash).toBe(expectedHash);
    expect(generatedPlan.schemaVersion).toBe(FLIGHT_SNAPSHOT_SCHEMA_VERSION);
    expect((generatedPlan.input as Record<string, unknown>).flightMinutesPerBattery).toBe(20);
    expect(generatedPlan.photoCount).toBeGreaterThan(0);

    // Saved fingerprint matches the current settings → exports unlock.
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /DJI Pilot 2/ })).toHaveAttribute(
        "href",
        `/api/aerial/missions/${MISSION_ID}/flight-plan/export?format=wpml`
      )
    );
    expect(screen.getByRole("link", { name: /Litchi/ })).toHaveAttribute(
      "href",
      `/api/aerial/missions/${MISSION_ID}/flight-plan/export?format=litchi`
    );
    expect(screen.getByRole("link", { name: /Any GIS/ })).toHaveAttribute(
      "href",
      `/api/aerial/missions/${MISSION_ID}/flight-plan/export?format=kml`
    );
    expect(screen.queryByText(/Saved flight lines do not match/)).not.toBeInTheDocument();
    expect(screen.getByText("No return-to-home altitude is recorded. Set one on the controller. It is not in these files.")).toBeInTheDocument();

    typeInto(/Usable flight minutes/, "18");
    expect(screen.queryByRole("link", { name: /DJI Pilot 2/ })).toBeNull();
    typeInto(/Usable flight minutes/, "20");

    // Drift ONE parameter: the stale warning fires and exports lock again.
    typeInto(/Side overlap/, "72");
    expect(screen.getByText(/Saved flight lines do not match/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /DJI Pilot 2/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Exports are locked until the saved lines match/)).toBeInTheDocument();

    // Drift back: fresh again, exports return.
    typeInto(/Side overlap/, "70");
    expect(screen.queryByText(/Saved flight lines do not match/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /DJI Pilot 2/ })).toBeInTheDocument();

    // A height that cannot be saved is refused, not dropped.
    typeInto(/Return-to-home altitude/, "0");
    fireEvent.click(screen.getByRole("button", { name: "Save flight plan" }));
    expect(screen.getByText(/Return-to-home altitude must be more than 0 m/)).toBeInTheDocument();
    expect(fetchCalls.filter((call) => call.init?.method === "PUT")).toHaveLength(1);
    typeInto(/Return-to-home altitude/, "60");
    fireEvent.click(screen.getByRole("button", { name: "Save flight plan" }));
    expect(await screen.findByText("Set the return-to-home altitude to 60 m on the controller. It is not in these files.")).toBeInTheDocument();
  });

  it("keeps exports locked for saved lines that do not name their settings", async () => {
    const settings = { altitude: 85, front: 80, side: 70, speed: 6, pitch: -90, margin: 4 };
    const hash = hashFlightPlanParams({
      aoiGeojson: AOI, cameraKey: "generic-1-inch-20mp", targetGsdCmPerPx: null, altitudeAglM: settings.altitude,
      frontOverlapPct: settings.front, sideOverlapPct: settings.side, speedMS: settings.speed,
      gimbalPitchDeg: settings.pitch, crossGrid: false, boundaryMarginM: settings.margin, corridorWidthM: null,
    });
    const plan = (paramsHash?: string) => ({
      schemaVersion: FLIGHT_SNAPSHOT_SCHEMA_VERSION, paramsHash, altitudeM: settings.altitude, gsdCm: 2.3,
      lines: [{ index: 0, grid: "primary", start: [0, 0], end: [0, 1], headingDeg: 0, lengthM: 9, photoPoints: [[0, 0]] }],
      lineCount: 1, photoCount: 1, totalFlightDistanceM: 9, estimatedDurationSeconds: 9, estimatedBatteryLegs: 1,
      assumptions: [], input: { speedMps: settings.speed, flightMinutesPerBattery: 20, turnAllowanceSeconds: 8 },
    });
    const load = (paramsHash?: string) => vi.mocked(fetch).mockResolvedValueOnce(Response.json({ flightPlan: {
      camera_key: "generic-1-inch-20mp", target_gsd_cm_per_px: null, altitude_agl_m: settings.altitude,
      front_overlap_pct: settings.front, side_overlap_pct: settings.side, speed_m_s: settings.speed,
      gimbal_pitch_deg: settings.pitch, cross_grid: false, boundary_margin_m: settings.margin, corridor_width_m: null,
      crew_pilot_name: null, rth_altitude_m: null, notes: null, generated_plan: plan(paramsHash), generated_with: hash,
    } }));
    load();
    const view = render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit />);
    expect(await screen.findByText("Generate the flight lines again")).toBeInTheDocument();
    expect(screen.getByText(/saved before OpenPlan recorded.*Generate the lines again/)).toBeInTheDocument();
    expect(screen.queryByText(/do not match/)).toBeNull();
    expect(screen.queryByRole("link", { name: /DJI Pilot 2/ })).toBeNull();
    view.unmount();
    load();
    const viewer = render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit={false} />);
    expect(await screen.findByText(/Ask an editor to generate, check and save them again/)).toBeInTheDocument();
    viewer.unmount();
    load("old area");
    const other = render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit />);
    expect(await screen.findByText("Saved flight lines do not match")).toBeInTheDocument();
    other.unmount();
    load(hash);
    render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit />);
    expect(await screen.findByRole("link", { name: /DJI Pilot 2/ })).toBeInTheDocument();
  });

  it("read-only members see no form but keep the saved plan and exports", async () => {
    render(<FlightPlanEditor missionId={MISSION_ID} aoiGeojson={AOI} canEdit={false} />);
    await waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0));
    expect(screen.getByText(/Read-only access/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save flight plan" })).not.toBeInTheDocument();
  });
});

describe("Repeat visit draft", () => {
  const projectId = "11111111-1111-4111-8111-111111111111";
  const newId = "55555555-5555-4555-8555-555555555555";
  const props = { missionId: MISSION_ID, aoiGeojson: AOI, canEdit: true, projectId, missionTitle: "Site" };
  const launcher = { name: "Plan repeat visit" };
  const row = {
    camera_key: "generic-1-inch-20mp", altitude_agl_m: "85", target_gsd_cm_per_px: null,
    front_overlap_pct: "83", side_overlap_pct: "71", speed_m_s: "6", gimbal_pitch_deg: "-89",
    cross_grid: true, boundary_margin_m: "4", notes: "Approved", crew_pilot_name: "Pat",
    rth_altitude_m: 125, generated_with: "stale", generated_plan: {},
  };
  function loadSaved() {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ flightPlan: row }));
  }
  it("cancels without a write, then confirms only the edited settings and area for a new visit", async () => {
    loadSaved();
    render(<FlightPlanEditor {...props} />);
    const button = await screen.findByRole("button", launcher);
    typeInto(/Ground speed/, "12");
    fireEvent.click(button);
    const draft = within(screen.getByRole("dialog"));
    expect(draft.getByLabelText(/Flight altitude/)).toHaveValue(85);
    expect(draft.getByLabelText(/Ground speed/)).toHaveValue(6);
    expect(draft.queryByDisplayValue("Pat")).toBeNull();
    expect(draft.queryByDisplayValue("Approved")).toBeNull();
    expect(draft.queryByRole("link", { name: /DJI Pilot/ })).toBeNull();
    fireEvent.click(draft.getByRole("button", { name: "Change boundary" }));
    expect(draft.getByRole("button", { name: "Create planned visit" })).toBeDisabled();
    fireEvent.click(draft.getByRole("button", { name: "Keep previous boundary" }));
    fireEvent.change(draft.getByLabelText("Camera"), { target: { value: "dji-mavic-3-enterprise-wide" } });
    fireEvent.click(draft.getByRole("button", { name: "Cancel" }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Ground speed/)).toHaveValue(12);
    expect(screen.getByLabelText("Camera")).toHaveValue(row.camera_key);

    fireEvent.click(button);
    const again = within(screen.getByRole("dialog"));
    expect(again.getByLabelText("Camera")).toHaveValue(row.camera_key);
    fireEvent.change(again.getByLabelText("Camera"), { target: { value: "dji-mavic-3-enterprise-wide" } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ missionId: newId, settingsSaved: true }));
    fireEvent.click(again.getByRole("button", { name: "Create planned visit" }));
    expect(await again.findByRole("link", { name: /Open.*visit/ })).toHaveAttribute("href", `/aerial/missions/${newId}?tab=plan`);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = vi.mocked(fetch).mock.calls[1];
    expect(url).toBe("/api/aerial/missions");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      projectId, title: "Repeat visit: Site", repeat: { missionId: MISSION_ID, aoiGeojson: AOI,
        settings: { cameraKey: "dji-mavic-3-enterprise-wide", altitudeAglM: 85, frontOverlapPct: 83,
          sideOverlapPct: 71, speedMS: 6, gimbalPitchDeg: -89, crossGrid: true, boundaryMarginM: 4 } },
    });
  });

  it("keeps an edited draft after refusal and links to a partial save without offering a duplicate", async () => {
    loadSaved();
    render(<FlightPlanEditor {...props} />);
    fireEvent.click(await screen.findByRole("button", launcher));
    const draft = within(screen.getByRole("dialog"));
    fireEvent.change(draft.getByLabelText("Visit name"), { target: { value: "April" } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Try again." }, { status: 500 }));
    fireEvent.click(draft.getByRole("button", { name: "Create planned visit" }));
    await draft.findByText(/Try again/);
    expect(draft.getByLabelText("Visit name")).toHaveValue("April");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ missionId: newId, settingsSaved: false }));
    fireEvent.click(draft.getByRole("button", { name: "Create planned visit" }));
    await draft.findByText(/settings were not saved/i);
    expect(draft.queryByRole("button", { name: "Create planned visit" })).toBeNull();
    expect(draft.getByRole("link")).toHaveAttribute("href", `/aerial/missions/${newId}?tab=plan`);
  });

  it("leaves settings the earlier mission never recorded blank and unsent", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      flightPlan: { ...row, boundary_margin_m: null, speed_m_s: null, gimbal_pitch_deg: null },
    }));
    render(<FlightPlanEditor {...props} missionTitle="Repeat visit: Site" />);
    fireEvent.click(await screen.findByRole("button", launcher));
    const draft = within(screen.getByRole("dialog"));
    expect(draft.getByLabelText("Visit name")).toHaveValue("Repeat visit: Site");
    for (const label of [/Boundary margin/, /Ground speed/, /Gimbal pitch/]) {
      expect(draft.getByLabelText(label)).toHaveValue(null);
    }
    // A margin somebody typed is still checked.
    fireEvent.change(draft.getByLabelText(/Boundary margin/), { target: { value: "-3" } });
    fireEvent.click(draft.getByRole("button", { name: "Create planned visit" }));
    await draft.findByText(/Check speed, margin/);
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(draft.getByLabelText(/Boundary margin/), { target: { value: "" } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ missionId: newId, settingsSaved: true }));
    fireEvent.click(draft.getByRole("button", { name: "Create planned visit" }));
    await draft.findByRole("link", { name: /Open.*visit/ });
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)).repeat.settings).toEqual({
      cameraKey: row.camera_key, altitudeAglM: 85, frontOverlapPct: 83, sideOverlapPct: 71, crossGrid: true,
    });
  });

  it("moves focus to the boundary button after a new boundary is applied, and sends that boundary", async () => {
    loadSaved();
    render(<FlightPlanEditor {...props} />);
    fireEvent.click(await screen.findByRole("button", launcher));
    const draft = within(screen.getByRole("dialog"));
    fireEvent.click(draft.getByRole("button", { name: "Change boundary" }));
    const use = draft.getByRole("button", { name: "Use this boundary" });
    use.focus();
    fireEvent.click(use);
    expect(draft.getByRole("button", { name: "Change boundary" })).toHaveFocus();
    expect(draft.getByText("3 boundary points")).toBeInTheDocument();
    expect(mayHaveUnsavedWork()).toBe(true);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ missionId: newId, settingsSaved: true }));
    fireEvent.click(draft.getByRole("button", { name: "Create planned visit" }));
    await draft.findByRole("link", { name: /Open.*visit/ });
    expect(mayHaveUnsavedWork()).toBe(false);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)).repeat.aoiGeojson.coordinates)
      .toEqual([[[1, 2], [2, 2], [2, 3], [1, 2]]]);
  });

  it("keeps focus on the create button through a refused save and sends a double press once", async () => {
    loadSaved();
    render(<FlightPlanEditor {...props} />);
    fireEvent.click(await screen.findByRole("button", launcher));
    const draft = within(screen.getByRole("dialog"));
    const create = draft.getByRole("button", { name: "Create planned visit" });
    const pending = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    create.focus();
    fireEvent.click(create);
    expect(create).toHaveTextContent("Creating…");
    expect(create).toBeEnabled();
    expect(create).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(create);
    expect(fetch).toHaveBeenCalledTimes(2);
    pending.resolve(Response.json({ error: "Try again." }, { status: 500 }));
    await draft.findByText(/Try again/);
    expect(create).toHaveFocus();
    expect(create).toHaveAttribute("aria-disabled", "false");
  });

  it("has no repeat action until settings exist under a linked project", async () => {
    const view = render(<FlightPlanEditor {...props} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Save flight plan" })).toBeEnabled());
    expect(screen.queryByRole("button", launcher)).toBeNull();
    view.unmount();
    loadSaved();
    render(<FlightPlanEditor {...props} projectId={undefined} />);
    await screen.findByText("Saved flight lines do not match");
    expect(screen.queryByRole("button", launcher)).toBeNull();
  });

  it("offers no repeat to a viewer or when the read fails", async () => {
    loadSaved();
    const view = render(<FlightPlanEditor {...props} canEdit={false} />);
    await screen.findByText("Saved flight lines do not match");
    expect(screen.queryByRole("button", launcher)).toBeNull();
    view.unmount();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 500 }));
    render(<FlightPlanEditor {...props} />);
    await screen.findByText("Saved flight plan unavailable");
    expect(screen.queryByRole("button", launcher)).toBeNull();
    expect(screen.getByRole("button", { name: "Save flight plan" })).toBeDisabled();
  });
});
