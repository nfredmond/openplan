import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/safety/safety-crash-map", () => ({
  // The real module also exports the z-order anchor the workspace hands to
  // `useWorkspaceGisMapBinding`. A factory mock replaces the WHOLE module, so
  // omitting it makes the import `undefined` and the render throws — which is
  // how a stub silently becomes the thing under test.
  safetyWorkspaceGisAnchorLayerId: () => undefined,
  SafetyCrashMap: () => <div data-testid="safety-crash-map" />,
}));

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
          [-121.3, 39.1],
          [-120.3, 39.1],
          [-120.3, 39.6],
          [-121.3, 39.6],
          [-121.3, 39.1],
        ],
      ],
    });
    return (
      <>
      <button
        onClick={() => {
          onCorridorChange(shape);
          onPlaceResolved?.({
            kind: "county",
            geoid: "06057",
            label: "Nevada County",
            geojson: JSON.parse(shape),
            bbox: {},
          });
        }}
      >
        pick-ca-county
      </button>
      <button onClick={() => onCorridorChange(shape)}>draw-area</button>
      </>
    );
  },
}));

import { SafetyWorkspace } from "@/components/safety/safety-workspace";
import { CrashExportButton } from "@/components/safety/crash-export-button";
import type { SafetyCrashFeature, SafetyIngestSummary, SafetyLiveCrashRead } from "@/lib/safety/client-types";
import { SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE } from "@/lib/safety/crash-evidence";

/**
 * THE SHIPPED-INVISIBLE DEFECT CLASS, guarded for this feature specifically.
 *
 * `every-api-route-has-a-caller.test.ts` does NOT catch a broken export here,
 * and that is measured, not assumed: two mutations — pointing the button at the
 * map route instead of the export route, and deleting the button from the
 * workbench entirely — both left that guard green. Its matcher cannot separate
 * `/api/safety/crashes/export` from the `/api/safety/crashes` call sitting a few
 * lines away, which is the substring blind spot the caller guard is known to
 * have. A route with a "caller" that is really a different route's caller is
 * exactly the eleven-times-over defect this repository keeps shipping.
 *
 * So the reachability claim is made where only the real surface can answer it:
 * render the actual Safety workbench, click the actual control, and assert on
 * the URL the browser was actually sent to.
 */

function ingest(over: Partial<SafetyIngestSummary> = {}): SafetyIngestSummary {
  return {
    id: "ingest-1",
    sourceLabel: "California Crash Reporting System (CCRS)",
    attribution: "California Highway Patrol, CCRS (public domain).",
    coverageState: "ccrs_ca_statewide",
    severityCompleteness: "kabco_full",
    status: "ready",
    crashCount: 1180,
    geocodedCount: 1089,
    truncated: false,
    yearsRequested: [2025],
    fetchError: null,
    createdAt: "2026-07-23T00:00:00.000Z",
    ...over,
  };
}

function crashResponse(matchedCount: number, custodyWarning?: string, answer: { acquisition?: null } = {}) {
  return {
    ok: true,
    json: async () => ({
      type: "FeatureCollection",
      features: [],
      returnedCount: 0,
      matchedCount,
      undrawableCount: 0,
      truncated: false,
      limit: 2000,
      ...(custodyWarning ? { custodyWarning } : {}),
      ...answer,
    }),
  } as Response;
}

/** The crash route's answer for a newly picked area: no finished retrieval of exactly that area, and no warning. */
const newAreaResponse = () => crashResponse(0, undefined, { acquisition: null });

// The crash route's answer when the retrieval asked for by id is gone. The same
// sentence is pinned on the route in safety-acquisition-custody-route.test.ts.
const NO_RETRIEVAL_WARNING = "No retrieved crashes are available here. No crash count has been established.";

/** A saved area, so the retrieval passed in stays the one on screen. */
const SAVED_AREA = {
  corridorText: JSON.stringify({
    type: "Polygon",
    coordinates: [[[-121.3, 39.1], [-120.3, 39.1], [-120.3, 39.6], [-121.3, 39.6], [-121.3, 39.1]]],
  }),
  place: null,
  label: null,
  origin: "project" as const,
  originLabel: "the saved test area",
};

/** The href the button navigates to, captured without navigating. */
let navigatedTo: string | null = null;

describe("a planner can actually download the crashes they are looking at", () => {
  beforeEach(() => {
    navigatedTo = null;
    vi.stubGlobal("fetch", vi.fn(async () => crashResponse(1089)) as unknown as typeof fetch);
    // jsdom refuses real navigation; intercepting the assignment is also how the
    // URL becomes assertable, which is the whole point of this file.
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...window.location,
        set href(value: string) {
          navigatedTo = value;
        },
        get href() {
          return navigatedTo ?? "http://localhost/";
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("offers CSV and GeoJSON on the Safety workbench once a study area is set", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    fireEvent.click(screen.getByText("pick-ca-county"));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Download CSV/ })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Download GeoJSON/ })).toBeInTheDocument();
  });

  it("sends the browser to the EXPORT route, carrying the workbench's own filters", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    fireEvent.click(screen.getByText("pick-ca-county"));
    await waitFor(() => screen.getByRole("button", { name: /Download CSV/ }));

    fireEvent.click(screen.getByRole("button", { name: /Download CSV/ }));

    expect(navigatedTo).not.toBeNull();
    const url = new URL(navigatedTo!, "http://localhost");
    // The EXPORT route, not the capped map route it sits beside.
    expect(url.pathname).toBe("/api/safety/crashes/export");
    expect(url.searchParams.get("format")).toBe("csv");
    expect(url.searchParams.get("workspaceId")).toBe("ws-1");
    // The extent the planner is looking at, so the file matches the screen.
    expect(url.searchParams.get("minLon")).toBe("-121.3");
    expect(url.searchParams.get("maxLat")).toBe("39.6");
    // And the workbench's live filter selection — the workbench opens with
    // property-damage-only switched off, so the export must inherit that or the
    // file silently contains a category the screen does not.
    const severity = url.searchParams.get("severity");
    expect(severity).toBeTruthy();
    expect(severity!.split(",")).not.toContain("pdo");
    expect(severity!.split(",")).toContain("fatal");
  });

  it("asks for GeoJSON when GeoJSON is what was clicked", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    fireEvent.click(screen.getByText("pick-ca-county"));
    await waitFor(() => screen.getByRole("button", { name: /Download GeoJSON/ }));
    expect(screen.getByText(/matching your filters in this area/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download GeoJSON/ }));
    expect(new URL(navigatedTo!, "http://localhost").searchParams.get("format")).toBe("geojson");
  });

  it("lets a viewer compare saved records without losing dates after a failed read", async () => {
    const fetchMock = vi.fn(async (url: string) => String(url).includes("/export")
      ? ({ ok: false, json: async () => ({ error: "Read failed. Try again." }) } as Response) : crashResponse(1089));
    vi.stubGlobal("fetch", fetchMock);
    render(<SafetyWorkspace canWriteReports={false} workspaceId="ws-1" latestIngest={ingest()} studyArea={SAVED_AREA} />);
    fireEvent.click(await screen.findByText("Before and after construction"));
    for (const [label, day] of [["Before start", "2018-01-01"], ["Before end", "2019-12-31"],
      ["After start", "2021-01-01"], ["After end", "2022-12-31"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: day } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Compare crash records" }));
    expect(await screen.findByText("Read failed. Try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("After end")).toHaveValue("2022-12-31");
    const params = new URL(fetchMock.mock.calls.find(([url]) => url.includes("/export"))![0], "http://localhost").searchParams;
    expect(params.get("format")).toBe("periods");
    expect(params.get("ingestId")).toBe("ingest-1");
    expect(params.get("severity")).toContain("fatal");
    expect(params.has("yearFrom")).toBe(false);

    const saved: Blob[] = [];
    URL.createObjectURL = blob => { saved.push(blob as Blob); return "blob:periods"; };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      csv: "Before,2\nAfter,1\n", before: 2, after: 1, beforeRate: null, afterRate: null,
      beforeYears: "2018, 2019", afterYears: "2021, 2022", filters: ["Severity: Fatal"],
      omitted: "2020-01-01 to 2020-12-31", difference: -1, annual: false, source: "Public file",
      caution: "Counts alone cannot show whether the project caused a change.",
      cutoffNote: "The source gives no publication cutoff, so recent months may be incomplete.",
    })));
    fireEvent.click(screen.getByRole("button", { name: "Compare crash records" }));
    expect(await screen.findByText(/After minus before/)).toHaveTextContent("-1");
    expect(screen.getByText(/recent months may be incomplete/)).toBeVisible();
    expect(screen.getByText(/Construction dates omitted/)).toHaveTextContent("2020-01-01 to 2020-12-31");
    fireEvent.click(screen.getByRole("button", { name: "Comparison table (CSV)" }));
    expect(await saved[0].text()).toBe("Before,2\nAfter,1\n");
    fireEvent.change(screen.getByLabelText("After end"), { target: { value: "2022-09-30" } });
    expect(screen.queryByText(/After minus before/)).toBeNull();
  });

  it("fetches the crash history table and shows a refusal without leaving the page", async () => {
    const reason = "24,000 crashes match and this table can count 20,000. Choose fewer years or a smaller area.";
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes("/export")
        ? ({ ok: false, json: async () => ({ error: reason }) } as Response)
        : crashResponse(1089)
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    fireEvent.click(screen.getByText("pick-ca-county"));
    fireEvent.click(await screen.findByRole("button", { name: "Crash history table (CSV)" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(navigatedTo).toBeNull();
    const url = new URL(String(fetchMock.mock.calls.find(([href]) => String(href).includes("/export"))![0]), "http://localhost");
    expect(url.pathname).toBe("/api/safety/crashes/export");
    expect(url.searchParams.get("format")).toBe("history");
    expect(url.searchParams.get("studyArea")).toBe("Nevada County");
  });

  it("does not send a drawn area's raw geometry as its name", async () => {
    // The route accepts 200 characters, so a geometry there fails every format.
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    fireEvent.click(screen.getByText("draw-area"));
    await waitFor(() => expect(screen.getByRole("button", { name: /Download CSV/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Download CSV/ }));
    expect(new URL(navigatedTo!, "http://localhost").searchParams.has("studyArea")).toBe(false);
  });

  // Each reason names the next thing to do, and none describes a control the
  // planner cannot see yet (walk defect 102).
  it("asks for a study area first, before filters or counts exist", () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);

    const sidebar = screen.getByTestId("safety-sidebar");
    expect(sidebar).toHaveTextContent("Choose a study area and retrieve crashes first.");
    expect(sidebar).not.toHaveTextContent(/Nothing matches|No crashes loaded/);
    expect(sidebar).toHaveTextContent("Filters appear after you choose a study area and retrieve crashes.");
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
  });

  it("names the retrieval as the next step in a workspace with none, and stays disabled while loading", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })) as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    fireEvent.click(screen.getByText("pick-ca-county"));

    expect(await screen.findByText("Nothing to export until crashes load.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
    answer(newAreaResponse());
    expect(await screen.findByText("Retrieve crashes for this area first.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
  });

  it("says a newly picked area's incomplete retrieval once, as the alert, and names the next step", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => crashResponse(0, SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE)) as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    fireEvent.click(screen.getByText("pick-ca-county"));

    expect(await screen.findByText("Retrieve crashes for this area first.")).toBeInTheDocument();
    expect(screen.getAllByText(SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE)).toHaveLength(1);
  });

  it("keeps the route's warning when the retrieval on screen can no longer be found", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => crashResponse(0, NO_RETRIEVAL_WARNING)) as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} studyArea={SAVED_AREA} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(NO_RETRIEVAL_WARNING);
    expect(screen.getByTestId("safety-sidebar")).not.toHaveTextContent(/Nothing matches/);
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
  });

  // Picking another area clears the retrieval on screen, and the crash route
  // then looks only for a finished retrieval of exactly the new area. A larger
  // or unfinished one can still hold crashes there.
  it("claims nothing about what is stored for a newly picked area", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => newAreaResponse()) as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    fireEvent.click(screen.getByText("pick-ca-county"));

    const sidebar = screen.getByTestId("safety-sidebar");
    await waitFor(() => expect(sidebar).toHaveTextContent("Retrieve crashes for this area first."));
    expect(sidebar).not.toHaveTextContent(/stored for this area|Nothing matches/);
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
  });

  it("blames the filters only when a source has answered for this area", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => crashResponse(0)) as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} studyArea={SAVED_AREA} />);

    expect(await screen.findByText(/Nothing matches these filters in this area/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
  });

  it("says no source covers the area, and does not ask for a retrieval that already ran", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => crashResponse(0, SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE)) as unknown as typeof fetch);
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({ status: "no_coverage", coverageState: "out_of_coverage", crashCount: 0, geocodedCount: 0 })}
        studyArea={SAVED_AREA}
      />
    );

    const sidebar = screen.getByTestId("safety-sidebar");
    await waitFor(() => expect(sidebar).toHaveTextContent("No source covers this area, so there is nothing to export."));
    expect(sidebar).not.toHaveTextContent(/Retrieve crashes for this area first|Nothing matches/);
    // What the crash route answers for any retrieval that is not finished
    // crashes. It stays the alert and is not repeated under the buttons.
    expect(screen.getAllByText(SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();
  });
});

describe("the crash history table from a live read", () => {
  const crash: SafetyCrashFeature = {
    type: "Feature",
    geometry: { type: "Point", coordinates: [-100, 40] },
    properties: {
      kind: "safety_crash", id: "live:1", externalId: "1", sourceId: "fars-national", collisionDate: null, collisionYear: 2023,
      severity: "fatal", killedCount: 2, injuredCount: null, pedestrianInvolved: true, bicyclistInvolved: false,
      motorcyclistInvolved: false, collisionType: null, lighting: null, weather: null,
    },
  };
  const read: SafetyLiveCrashRead = {
    sourceId: "fars-national", sourceLabel: "National fatal crash file", attribution: null, coverageState: "fars_fatal_only",
    severityCompleteness: "fatal_only", crashCount: 3, geocodedCount: 1, truncated: false, yearsRequested: [2022, 2023],
    yearsCovered: [2023], collection: { type: "FeatureCollection", features: [crash] }, retrievedAt: "2026-12-24T20:00:00.000Z",
  };
  const saved: Blob[] = [];
  const filters = {};

  function open(over: Partial<SafetyLiveCrashRead> = {}) {
    saved.length = 0;
    vi.stubGlobal("fetch", vi.fn());
    URL.createObjectURL = (blob) => { saved.push(blob as Blob); return "blob:table"; };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const button = (props: Partial<Parameters<typeof CrashExportButton>[0]> = {}) => (
      <CrashExportButton
        workspaceId="ws-1" projectId={null} bbox={{ minLon: -101, minLat: 39, maxLon: -99, maxLat: 41 }} filters={filters}
        studyAreaLabel={null} liveFeatures={[crash]} liveRead={{ ...read, ...over }} disabledReason={null} {...props}
      />
    );
    const { rerender } = render(button());
    fireEvent.click(screen.getByRole("button", { name: "Crash history table (CSV)" }));
    return (props: Parameters<typeof button>[0]) => rerender(button(props));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is built in the browser from the crashes held", async () => {
    open({ publishedThrough: "2023-12-31" });
    await waitFor(() => expect(saved).toHaveLength(1));
    const csv = await saved[0].text();
    expect(csv).toContain("2023,1,1,Not in this source");
    expect(csv).toContain("2 of the 3 reported crashes in this retrieval have no coordinates and are not counted in this table.");
    expect(csv).not.toContain("counted in the totals");
    expect(csv).toContain("runs through 2023-12-31.");
    expect(csv).toContain("Years with no matching crashes,2022.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is withheld when the read stopped at the record cap", async () => {
    open({ truncated: true });
    expect(await screen.findByRole("alert")).toHaveTextContent(/record cap/);
    expect(saved).toHaveLength(0);
  });

  it.each([
    ["area", { bbox: { minLon: -100.5, minLat: 39, maxLon: -99, maxLat: 41 } }],
    ["acquisition", { ingestId: "ingest-2" }],
    ["live read", { liveRead: { ...read, retrievedAt: "2026-12-24T21:00:00.000Z" } }],
    ["filters", { filters: { yearFrom: 2023 } }],
  ])("clears the reason when the %s changes, and keeps it otherwise", async (_what, change) => {
    const update = open({ truncated: true });
    await screen.findByRole("alert");
    update({});
    expect(screen.getByRole("alert")).toBeInTheDocument();
    update(change);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
