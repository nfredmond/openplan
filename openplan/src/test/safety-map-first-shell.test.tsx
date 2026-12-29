/**
 * MOVING THE PANELS MUST NOT DROP A CAVEAT.
 *
 * ═══ WHY THIS FILE EXISTS ═══
 *
 * Safety was rebuilt from a scrolling stack of cards with a 520px map two thirds
 * of the way down it into a map that fills the surface with a docked sidebar.
 * Every panel moved. Safety's caveats are not decoration — the RTP and grant
 * lanes cite these figures, and each one is qualified by a sentence that must
 * travel with it: a live read is not a saved acquisition, a fatality census
 * records nothing but fatalities, a source that cannot separate KABCO A cannot
 * produce a KSI, property-damage counts are not comparable between agencies,
 * collisions with no casualty count belong to no severity band, an empty map is
 * not evidence that no crashes occurred.
 *
 * A layout change is exactly the kind of edit that quietly drops one of those
 * sentences while every other test stays green, because no other test asserts
 * the whole set at once. This one enumerates them.
 *
 * ═══ WHAT THIS FILE CANNOT PROVE ═══
 *
 * jsdom applies no stylesheet, has no box model and does not run Mapbox GL. It
 * cannot show that the map fills the surface, that the sidebar scrolls on its
 * own, or that anything is visible. Those were measured in a real browser: at
 * 1600×900 the map went from 558×210 to 558×457 (the full height the app shell
 * leaves), and at 390×844 the shell becomes one scrolling column with a 256px
 * map on top. What is proved here is that every panel and every sentence is
 * still rendered and still attached to its figure.
 */
import { AerialOrthoLayerProvider } from "@/components/cartographic/aerial-ortho-layer-context";
import { CartographicProvider } from "@/components/cartographic/cartographic-context";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SafetyWorkspace } from "@/components/safety/safety-workspace";
import { resolvePublicBasemapConfig } from "@/lib/cartographic/basemaps";
import {
  SAFETY_CRASH_DATA_CAVEAT,
  SAFETY_FATAL_ONLY_CAVEAT,
  SAFETY_LIVE_READ_CAVEAT,
  SAFETY_PDO_COMPARABILITY_CAVEAT,
  SAFETY_SEVERITY_COMPLETENESS_CAVEAT,
  SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT,
} from "@/lib/safety/caveats";
import type { SafetyIngestSummary } from "@/lib/safety/client-types";
import type { FitInstruction } from "@/lib/cartographic/geometry-bbox";
import {
  HIGH_INJURY_NETWORK_PARAMETERS,
  type HighInjuryNetwork,
  type HighInjuryNetworkSegment,
} from "@/lib/safety/high-injury-network";

// The map is Mapbox-backed and jsdom runs no WebGL; the crash map's own
// behaviour is under test in `safety-map-first-crash-map.test.tsx`.
vi.mock("@/components/safety/safety-crash-map", () => ({
  // The real module also exports the z-order anchor the workspace hands to
  // `useWorkspaceGisMapBinding`. A factory mock replaces the WHOLE module, so
  // omitting it makes the import `undefined` and the render throws — which is
  // how a stub silently becomes the thing under test.
  safetyWorkspaceGisAnchorLayerId: () => undefined,
  SafetyCrashMap: ({
    styleUrl,
    onSelect,
    focus,
  }: {
    styleUrl: string;
    onSelect?: (id: string | null) => void;
    focus?: FitInstruction | null;
  }) => (
    <div data-testid="safety-crash-map" data-style-url={styleUrl} data-focus={JSON.stringify(focus ?? null)}>
      {/* Stands in for clicking a dot. The real map calls exactly this. */}
      <button onClick={() => onSelect?.("crash-7")}>click-a-collision</button>
    </div>
  ),
}));

// The shared any-US-place picker, stood in for so a study area can be chosen
// without driving the TIGERweb search.
vi.mock("@/components/models/study-area-picker", () => ({
  StudyAreaPicker: ({
    onCorridorChange,
    onPlaceResolved,
  }: {
    onCorridorChange: (t: string) => void;
    onPlaceResolved?: (p: unknown) => void;
  }) => {
    const shape = JSON.stringify({
      type: "Polygon",
      coordinates: [
        [
          [-83.2, 39.8],
          [-82.8, 39.8],
          [-82.8, 40.1],
          [-83.2, 40.1],
          [-83.2, 39.8],
        ],
      ],
    });
    return (
      <button
        onClick={() => {
          onCorridorChange(shape);
          onPlaceResolved?.({ kind: "county", geoid: "39049", label: "Franklin County" });
        }}
      >
        pick-a-county
      </button>
    );
  },
}));

const BASEMAPS = resolvePublicBasemapConfig({ mapboxToken: "pk.test", env: {} });

function ingest(over: Partial<SafetyIngestSummary> = {}): SafetyIngestSummary {
  return {
    id: "ingest-1",
    sourceLabel: "NHTSA Fatality Analysis Reporting System (FARS)",
    attribution: null,
    coverageState: "fars_us_national",
    severityCompleteness: "fatal_only",
    status: "ready",
    crashCount: 120,
    geocodedCount: 96,
    truncated: true,
    yearsRequested: [2023, 2022],
    fetchError: null,
    createdAt: "2026-08-13T00:00:00.000Z",
    ...over,
  };
}

function renderWorkspace(props: Partial<Parameters<typeof SafetyWorkspace>[0]> = {}) {
  return render(
    <SafetyWorkspace canWriteReports
      workspaceId="workspace-1"
      latestIngest={null}
      basemapChoices={BASEMAPS.choices}
      defaultBasemapId={BASEMAPS.defaultId}
      {...props}
    />
  );
}

beforeEach(() => {
  vi.spyOn(global, "fetch").mockResolvedValue({
    ok: true,
    json: async () => ({
      type: "FeatureCollection",
      features: [],
      returnedCount: 0,
      matchedCount: 0,
      undrawableCount: 0,
    }),
  } as unknown as Response);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the map-first shell", () => {
  it("puts the map and the controls on the same screen", () => {
    renderWorkspace();

    const shell = screen.getByTestId("safety-map-first-shell");
    const stage = screen.getByTestId("safety-map-stage");
    const sidebar = screen.getByTestId("safety-sidebar");

    // Both are children of the one shell: a sidebar rendered outside it would be
    // the old stacked page wearing new test ids.
    expect(shell).toContainElement(stage);
    expect(shell).toContainElement(sidebar);
    expect(stage).toContainElement(screen.getByTestId("safety-crash-map"));
  });

  it("keeps the module's one primary action, in the header card, inside the sidebar", () => {
    renderWorkspace();

    const actions = document.querySelectorAll(".module-intro-action");
    expect(actions).toHaveLength(1);
    const action = actions[0];
    expect(action.closest(".module-intro-actions")).not.toBeNull();
    expect(action.closest(".module-intro-card")).not.toBeNull();
    expect(screen.getByTestId("safety-sidebar")).toContainElement(action as HTMLElement);
    expect(action.textContent).toContain("Retrieve crash data");
  });

  it("hands the map the background the deployment opens on, and switches it", async () => {
    renderWorkspace();

    const defaultChoice = BASEMAPS.choices.find((choice) => choice.id === BASEMAPS.defaultId);
    expect(screen.getByTestId("safety-crash-map").dataset.styleUrl).toBe(defaultChoice?.styleUrl);

    // Through the real picker, not by calling a handler: a control nobody can
    // reach is this repo's most-repeated defect.
    fireEvent.click(screen.getByRole("button", { name: /map background/i }));
    const other = BASEMAPS.choices.find((choice) => choice.id !== BASEMAPS.defaultId);
    if (!other) throw new Error("the basemap fixture offers no second background");
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(other.label, "i") }));

    await waitFor(() =>
      expect(screen.getByTestId("safety-crash-map").dataset.styleUrl).toBe(other.styleUrl)
    );
  });

  it("says what the colours on the map mean, including the band that is not a rung", () => {
    renderWorkspace();

    /*
      EXACTLY TWO, and the count is the assertion rather than a floor. One is
      docked over the map from `lg` up; the other sits in the column and is the
      only one a phone gets, because the docked version covered a third of a
      256px map at 390×844. A change that deletes the second leaves the key
      perfectly fine on a laptop and gone on a phone — a difference jsdom cannot
      see any other way, since it applies no media queries and no stylesheet.
    */
    const keys = screen.getAllByTestId("safety-severity-key");
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      expect(key.textContent).toContain("Fatal");
      expect(key.textContent).toContain("Property damage only");
      expect(key.textContent).toContain("Not classified");
    }
  });
});

describe("a ranked road's map destination", () => {
  async function renderRoad(geometry: HighInjuryNetworkSegment["geometry"] = {
    type: "LineString",
    coordinates: [[-83.1, 39.9], [-83, 40]],
  }) {
    const network: HighInjuryNetwork = {
      status: "computed",
      basis: "fatal_only",
      method: "road_segments",
      years: [2022, 2023],
      segments: [{
        id: "road:example:0",
        rank: 1,
        tied: false,
        label: "Example Road",
        geometry,
        lengthMiles: 0.5,
        crashCount: 1,
        fatalCrashCount: 1,
        seriousInjuryCrashCount: null,
        crashesPerMile: 2,
        roadSource: "Retained test roads",
      }],
      crashesConsidered: 1,
      crashesPlaced: 1,
      segmentsWithCrashes: 1,
      roadMilesReviewed: 1,
      listedMiles: 0.5,
      listedCrashes: 1,
      roadSources: ["Retained test roads"],
      parameters: HIGH_INJURY_NETWORK_PARAMETERS,
    };
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        type: "FeatureCollection",
        features: [],
        returnedCount: 0,
        matchedCount: 1,
        undrawableCount: 0,
        highInjuryNetwork: network,
      }),
    } as Response);
    renderWorkspace({ latestIngest: ingest(), studyArea: {
      corridorText: JSON.stringify({
        type: "Polygon",
        coordinates: [[[-83.2, 39.8], [-82.8, 39.8], [-82.8, 40.1], [-83.2, 40.1], [-83.2, 39.8]]],
      }),
      place: null,
      label: "Saved road study area",
      origin: "project",
      originLabel: "Saved project",
    } });
    const road = await screen.findByRole("button", { name: "Show Example Road on map" });
    const stage = screen.getByRole("region", { name: "Safety map" });
    // jsdom has no scrollIntoView or physical layout. Observe the request on
    // its actual target, without replacing the panel or workspace handler.
    const scroll = vi.fn();
    Object.defineProperty(stage, "scrollIntoView", { configurable: true, value: scroll });
    const focus = vi.spyOn(stage, "focus");
    return { road, stage, scroll, focus };
  }

  it("keeps the camera request and reveals and focuses the map on each road activation", async () => {
    const { road, stage, scroll, focus } = await renderRoad();
    const map = screen.getByTestId("safety-crash-map");
    expect(map).toHaveAttribute("data-focus", "null");
    expect(stage).toHaveAttribute("tabindex", "-1");
    expect(scroll).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();

    for (const activation of [1, 2]) {
      road.focus();
      fireEvent.click(road);
      // Independent expected instruction at the real workspace-to-map seam.
      // The map double does not establish camera movement or visible pixels.
      expect(map).toHaveAttribute("data-focus", JSON.stringify({
        kind: "bbox", bbox: [[-83.1, 39.9], [-83, 40]],
      }));
      expect(scroll).toHaveBeenCalledTimes(activation);
      expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest" });
      expect(focus).toHaveBeenCalledTimes(activation);
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
      expect(stage).toHaveFocus();
      expect(stage).toContainElement(map);
      expect(screen.getByTestId("safety-map-first-shell")).toContainElement(stage);
      expect(screen.getByRole("button", { name: /map background/i })).toBeInTheDocument();
    }
  });

  it("leaves viewport, focus and camera alone when the road geometry cannot be framed", async () => {
    const { road, scroll, focus } = await renderRoad({ type: "LineString", coordinates: [] });
    road.focus();
    fireEvent.click(road);
    expect(screen.getByTestId("safety-crash-map")).toHaveAttribute("data-focus", "null");
    expect(scroll).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(road).toHaveFocus();
  });
});

describe("the legend keys the high-injury network (D7)", () => {
  async function renderRoadNetwork() {
    const network: HighInjuryNetwork = {
      status: "computed", basis: "fatal_only", method: "road_segments", years: [2022, 2023],
      segments: [{
        id: "road:example:0", rank: 1, tied: false, label: "Example Road",
        geometry: { type: "LineString", coordinates: [[-83.1, 39.9], [-83, 40]] },
        lengthMiles: 0.5, crashCount: 1, fatalCrashCount: 1, seriousInjuryCrashCount: null, crashesPerMile: 2,
        roadSource: "Retained test roads",
      }],
      crashesConsidered: 1, crashesPlaced: 1, segmentsWithCrashes: 1, roadMilesReviewed: 1, listedMiles: 0.5,
      listedCrashes: 1, roadSources: ["Retained test roads"], parameters: HIGH_INJURY_NETWORK_PARAMETERS,
    };
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ type: "FeatureCollection", features: [], returnedCount: 0, matchedCount: 1, undrawableCount: 0, highInjuryNetwork: network }),
    } as Response);
    renderWorkspace({ latestIngest: ingest(), studyArea: {
      corridorText: JSON.stringify({ type: "Polygon", coordinates: [[[-83.2, 39.8], [-82.8, 39.8], [-82.8, 40.1], [-83.2, 40.1], [-83.2, 39.8]]] }),
      place: null, label: "Saved road study area", origin: "project", originLabel: "Saved project",
    } });
    await screen.findByRole("button", { name: "Show Example Road on map" });
  }

  it("names the network in the legend while it is drawn, and drops it when hidden", async () => {
    await renderRoadNetwork();
    // Docked over the map and in the narrow-screen row.
    await waitFor(() => expect(screen.getAllByTestId("safety-hin-key")).toHaveLength(2));
    expect(screen.getAllByTestId("safety-hin-key")[0].textContent).toBe("High-injury network");
    fireEvent.click(screen.getByTestId("safety-hin-show-on-map"));
    expect(screen.queryAllByTestId("safety-hin-key")).toHaveLength(0);
  });

  it("has no network entry when no network is ranked", () => {
    renderWorkspace();
    expect(screen.queryAllByTestId("safety-hin-key")).toHaveLength(0);
  });
});

describe("every caveat survived the move", () => {
  it("carries the whole disclosure set for a stored fatality-census retrieval", async () => {
    renderWorkspace({ latestIngest: ingest(), studyArea: {
      corridorText: JSON.stringify({
        type: "Polygon",
        coordinates: [[[-83.2, 39.8], [-82.8, 39.8], [-82.8, 40.1], [-83.2, 40.1], [-83.2, 39.8]]],
      }),
      place: null,
      label: "Saved study area",
      origin: "project",
      originLabel: "Saved project",
    } });

    // The source, and what it covers.
    //
    // `findAllBy`, not `findBy`: as of 2026-08-13 the source's name appears
    // TWICE on purpose. The coverage banner names it, and so does the
    // mapped-area note under the study-area picker — which used to say "Pick a
    // California county" to every workspace on earth and now attributes the
    // ungeocoded crashes to whichever source actually reported them. Two
    // mentions of the real source is the correct state; one was the bug.
    expect(
      (await screen.findAllByText(/NHTSA Fatality Analysis Reporting System/)).length
    ).toBeGreaterThan(0);
    expect(screen.getByText(/120 reported · 96 mappable/)).toBeInTheDocument();
    // A fatality census records nothing else. The sentence opens the
    // serious-injury statement, which also says what that means for KSI.
    expect(screen.getByText((content) => content.startsWith(SAFETY_FATAL_ONLY_CAVEAT))).toBeInTheDocument();
    // The geocoding shortfall, computed from THIS extract rather than a constant.
    expect(screen.getByText(/24 of the 120 reported crashes/)).toBeInTheDocument();
    // The record cap.
    expect(screen.getByText(/Retrieval stopped at the record cap/)).toBeInTheDocument();
    // Property damage is withheld by default, and the sentence saying why.
    expect(screen.getByText(SAFETY_PDO_COMPARABILITY_CAVEAT)).toBeInTheDocument();
    // What the bracketed counts in the filter panel are counts OF.
    expect(await screen.findByText(/Counts include matching stored crashes in this area, even those beyond the map limit/)).toBeInTheDocument();
    // And the standing statement about what crash data is.
    expect(screen.getByText(new RegExp(SAFETY_CRASH_DATA_CAVEAT.slice(0, 60)))).toBeInTheDocument();
  });

  it("never lets an empty map read as a finding", () => {
    renderWorkspace();
    fireEvent.click(screen.getByText("pick-a-county"));

    expect(
      screen.getByText(/that is not evidence that no crashes occurred/i)
    ).toBeInTheDocument();
  });

  it("distinguishes a failed lookup from an absence of crashes", () => {
    renderWorkspace({ ingestsReadFailed: true });
    fireEvent.click(screen.getByText("pick-a-county"));

    expect(screen.getByText(/That is a failed lookup, not a finding/)).toBeInTheDocument();
  });

  it("keeps the live-read, completeness and unclassified sentences reachable", async () => {
    // A live read is the state with the most caveats attached to it, and the one
    // a layout change is most likely to strand: nothing is stored, so every
    // sentence about it exists only on this screen.
    vi.spyOn(global, "fetch").mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/ingest")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            status: "read_only",
            sourceLabel: "A state crash source",
            coverageState: "read_only_lane",
            severityCompleteness: "fatal_injury_only",
            crashCount: 3,
            geocodedCount: 3,
            truncated: false,
            yearsCovered: [],
            crashes: {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  geometry: { type: "Point", coordinates: [-83, 39.9] },
                  properties: {
                    id: "c1",
                    externalId: "E1",
                    sourceId: "state",
                    severity: "unknown",
                    collisionDate: "2024-01-02",
                    collisionYear: 2024,
                    killedCount: null,
                    injuredCount: null,
                  },
                },
              ],
            },
          }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          type: "FeatureCollection",
          features: [],
          returnedCount: 0,
          matchedCount: 0,
          undrawableCount: 0,
        }),
      } as unknown as Response);
    });

    renderWorkspace();
    fireEvent.click(screen.getByText("pick-a-county"));
    fireEvent.click(screen.getByRole("button", { name: /retrieve crash data/i }));

    expect(await screen.findByText(SAFETY_LIVE_READ_CAVEAT)).toBeInTheDocument();
    expect(screen.getByText(SAFETY_SEVERITY_COMPLETENESS_CAVEAT)).toBeInTheDocument();
    // No year came back, and that is stated rather than left as a small number.
    expect(screen.getByText(/No records came back for any year requested/)).toBeInTheDocument();
    // The collision on screen carries no casualty count from the source.
    expect(
      screen.getByText(new RegExp(SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT.slice(0, 60)))
    ).toBeInTheDocument();
  });

  it("opens the clicked collision in the sidebar, with its absences named", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [-83, 39.9] },
            properties: {
              id: "crash-7",
              externalId: "EXT-7",
              sourceId: "fars-us",
              severity: "fatal",
              collisionDate: "2024-05-06",
              collisionYear: 2024,
              killedCount: 1,
              injuredCount: null,
            },
          },
        ],
        returnedCount: 1,
        matchedCount: 1,
        undrawableCount: 0,
      }),
    } as unknown as Response);

    renderWorkspace({ latestIngest: ingest() });
    fireEvent.click(screen.getByText("pick-a-county"));

    await screen.findByText(/Showing 1 of 1 crashes/);

    // The selection is made the way the map makes it — through the callback the
    // stage is handed — and the record has to open in the SIDEBAR, because the
    // map now covers the space the old detail card sat under.
    fireEvent.click(screen.getByText("click-a-collision"));

    const record = await screen.findByRole("region", { name: /selected collision/i });
    expect(screen.getByTestId("safety-sidebar")).toContainElement(record);
    expect(record.textContent).toContain("EXT-7");
    // Never a fabricated zero for a count the source did not supply.
    expect(record.textContent).toContain("not reported");
    expect(record.textContent).toContain(
      "Fields shown as not reported are absent from the source record, not zero."
    );
  });
});

/*
  THE PANEL'S GROUPS (October 10, 2026 overhaul). Setup, layers and imports
  stopped sharing one scroll. The rule that matters: every caveat is in the
  group the page opens on, so a closed tab can never hide one.
*/
describe("the panel's groups", () => {
  it("opens on Crashes, with the study area, the filters and the standing caveat in view", () => {
    renderWorkspace();

    expect(screen.getByRole("tab", { name: "Crashes" })).toHaveAttribute("aria-selected", "true");
    const crashes = screen.getByRole("tabpanel", { name: "Crashes" });
    expect(crashes).not.toHaveAttribute("hidden");
    expect(crashes).toContainElement(screen.getByRole("region", { name: "Study area" }));
    expect(crashes).toHaveTextContent(SAFETY_CRASH_DATA_CAVEAT);
  });

  it("reads uploaded layers without a crash map and retries a failed list without claiming it is empty", async () => {
    const layer = {
      id: "bike", name: "Bike routes", workspaceId: "workspace-1",
      style: { color: "#114477" }, defaultVisible: true, currentVersion: { id: "v1" },
    };
    const catalogs = [
      { workspaceId: "other", layers: [] },
      { workspaceId: "workspace-1", layers: [{ layer }] },
    ];
    vi.mocked(global.fetch).mockImplementation(async (input) => {
      if (String(input) === "/api/workspace-gis/layers") return Response.json(catalogs.shift());
      return Response.json({ features: [] });
    });
    render(
      <CartographicProvider>
        <SafetyWorkspace canWriteReports workspaceId="workspace-1" latestIngest={null} />
      </CartographicProvider>
    );
    fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
    const panel = within(screen.getByTestId("safety-workspace-layers"));
    expect(panel.getByRole("status")).toHaveTextContent("Loading map layers");
    expect(panel.queryByText("None yet")).toBeNull();
    expect(await panel.findByRole("alert")).toHaveTextContent(/could not load/i);
    expect(panel.queryByText("None yet")).toBeNull();
    expect(panel.queryByText(/No layers uploaded/)).toBeNull();
    const retry = panel.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    expect(retry).toHaveFocus();
    expect(await panel.findByText("Bike routes")).toBeVisible();
    expect(screen.getByTestId("safety-workspace-layers")).toHaveFocus();
    expect(panel.getByText(/This site has no map/)).toBeVisible();
    expect(panel.queryByRole("alert")).toBeNull();
    expect(panel.queryByText(/1 of 1 on/)).toBeNull();
    expect(panel.getByRole("checkbox")).toBeDisabled();
    expect(vi.mocked(global.fetch).mock.calls.filter(([url]) => String(url).includes("workspace-gis"))
      .map(([url]) => url)).toEqual(["/api/workspace-gis/layers", "/api/workspace-gis/layers"]);
  });

  it("lists finished imagery without a map and offers no control that would do nothing", async () => {
    window.localStorage.setItem("openplan.cartographic.aerialOrthos.workspace-1", JSON.stringify({ "ortho-1": true }));
    vi.mocked(global.fetch).mockImplementation(async (input) =>
      Response.json(String(input) === "/api/map-layers/aerial-orthos"
        ? { state: "verified", notes: [], layers: [{
            custodyId: "ortho-1", missionTitle: "River crossing survey", projectName: null, byteSize: 2048,
            checksumSha256: "a".repeat(64), collectedAt: null, heldAt: null, pixelSizeM: null, nativeCrs: null,
          }] }
        : { workspaceId: "workspace-1", layers: [] })
    );
    try {
      render(
        <CartographicProvider>
          <AerialOrthoLayerProvider workspaceId="workspace-1">
            <SafetyWorkspace canWriteReports workspaceId="workspace-1" latestIngest={null} />
          </AerialOrthoLayerProvider>
        </CartographicProvider>
      );
      fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
      expect(await screen.findByRole("checkbox", { name: /River crossing survey/ })).toBeDisabled();
      expect(screen.queryByText("1 of 1 on")).toBeNull();
      expect(screen.queryByRole("button", { name: "Zoom to preview" })).toBeNull();
    } finally {
      window.localStorage.clear();
    }
  });

  it("says None yet only after the workspace returns an empty list", async () => {
    vi.mocked(global.fetch).mockImplementation(async () => Response.json({ workspaceId: "workspace-1", layers: [] }));
    render(
      <CartographicProvider>
        <SafetyWorkspace canWriteReports workspaceId="workspace-1" latestIngest={null} />
      </CartographicProvider>
    );
    fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
    expect(screen.queryByText("None yet")).toBeNull();
    expect(await screen.findByText("None yet")).toBeVisible();
    expect(screen.getByRole("link", { name: "data hub" })).toHaveAttribute("href", "/data-hub");
  });

  it("keeps the layer switches mounted while their tab is closed, and shows them on request", () => {
    renderWorkspace();

    const layers = document.getElementById("safety-panel-layers");
    expect(layers).not.toBeNull();
    expect(layers).toHaveAttribute("hidden");
    expect(layers?.childElementCount).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
    expect(layers).not.toHaveAttribute("hidden");
    expect(document.getElementById("safety-panel-crashes")).toHaveAttribute("hidden");
  });

  it("returns to Crashes when a collision is clicked on the map", () => {
    renderWorkspace();

    fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
    fireEvent.click(screen.getByRole("button", { name: "click-a-collision" }));
    expect(screen.getByRole("tab", { name: "Crashes" })).toHaveAttribute("aria-selected", "true");
  });
});
