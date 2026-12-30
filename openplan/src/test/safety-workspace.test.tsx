import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SafetyWorkspace } from "@/components/safety/safety-workspace";
import { ingestCrashesForStudyArea } from "@/lib/safety/ingest";
import {
  CRASH_RETRIEVAL_TIME_LIMIT_SECONDS,
  CRASH_SAVE_FAILURE_PREFIX,
  CRASH_STORE_NEEDS_WRITE_ACCESS,
  type SafetyIngestSummary,
} from "@/lib/safety/client-types";
import { CRASH_SEVERITY_BANDS } from "@/lib/safety/crash-filters";
import { recentCrashYears } from "@/lib/safety/crash-years";
import type { CrashRecord } from "@/lib/safety/sources/types";
import { findReadOnlyOnlyStudyArea } from "./helpers/crash-coverage-probe";
import { farsAdapter } from "@/lib/safety/sources/fars";

// Exercise the generic pending-migration fallback even though every production
// adapter at HEAD is now persistable.
beforeAll(() => {
  farsAdapter.persistable = false;
});

afterAll(() => {
  farsAdapter.persistable = true;
});

// The map is Mapbox-backed; this suite is about the honesty copy around it.
vi.mock("@/components/safety/safety-crash-map", () => ({
  // The real module also exports the z-order anchor the workspace hands to
  // `useWorkspaceGisMapBinding`. A factory mock replaces the WHOLE module, so
  // omitting it makes the import `undefined` and the render throws — which is
  // how a stub silently becomes the thing under test.
  safetyWorkspaceGisAnchorLayerId: () => undefined,
  SafetyCrashMap: () => <div data-testid="safety-crash-map" />,
}));

// Stand in for the shared any-US-place picker so a test can choose a study area
// without driving the TIGERweb search. Buttons mirror the three cases that
// matter: a CA county (lossless county filter), a CA city (bbox only), and an
// out-of-state county (bbox only).
vi.mock("@/components/models/study-area-picker", () => ({
  StudyAreaPicker: ({
    onCorridorChange,
    onPlaceResolved,
  }: {
    onCorridorChange: (t: string) => void;
    onPlaceResolved?: (p: unknown) => void;
  }) => {
    const ring = (west: number, south: number) =>
      JSON.stringify({
        type: "Polygon",
        coordinates: [
          [
            [west, south],
            [west + 1, south],
            [west + 1, south + 0.5],
            [west, south + 0.5],
            [west, south],
          ],
        ],
      });
    const poly = ring(-121.3, 39.1);
    const pick = (kind: string, geoid: string, shape = poly) => () => {
      onCorridorChange(shape);
      onPlaceResolved?.({ kind, geoid, label: geoid, geojson: JSON.parse(shape), bbox: { minLon: -121.3, minLat: 39.1, maxLon: -120.3, maxLat: 39.6 } });
    };
    return (
      <div>
        <button onClick={pick("county", "06057")}>pick-ca-county</button>
        <button onClick={pick("city", "0618100")}>pick-ca-city</button>
        <button onClick={pick("county", "48201")}>pick-tx-county</button>
        {/* A DIFFERENT boundary, for proving that changing the study area
            discards a live read rather than replotting it on new ground. */}
        <button onClick={pick("county", "39049", ring(-83.2, 39.8))}>pick-far-county</button>
      </div>
    );
  },
}));

/** Choose a study area, since nothing loads until the user picks one. */
function selectStudyArea(
  which: "ca-county" | "ca-city" | "tx-county" | "far-county" = "ca-county"
) {
  fireEvent.click(screen.getByText(`pick-${which}`));
}

function ingest(over: Partial<SafetyIngestSummary> = {}): SafetyIngestSummary {
  return {
    id: "ingest-1",
    sourceLabel: "California Crash Reporting System (CCRS)",
    attribution: "California Highway Patrol, CCRS (public domain).",
    coverageState: "ccrs_ca_statewide",
    severityCompleteness: "fatal_injury_only",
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

/** The same neutral boundary emitted by the default picker button. */
function seededStudyArea() {
  return {
    corridorText: JSON.stringify({
      type: "Polygon",
      coordinates: [[
        [-121.3, 39.1],
        [-120.3, 39.1],
        [-120.3, 39.6],
        [-121.3, 39.6],
        [-121.3, 39.1],
      ]],
    }),
    place: null,
    label: null,
    origin: "project" as const,
    originLabel: "the saved test area",
  };
}

/** A realistic POST /ingest response. */
function mockIngestResponse(over: Record<string, unknown> = {}) {
  return {
    ok: true,
    json: async () => ({
      ingestId: "ingest-9",
      status: "ready",
      sourceId: "ccrs-ca",
      sourceLabel: "California Crash Reporting System (CCRS)",
      coverageState: "ccrs_ca_statewide",
      severityCompleteness: "kabco_full",
      crashCount: 1180,
      geocodedCount: 1089,
      storedCount: 1089,
      truncated: false,
      yearsCovered: [2025],
      seriousInjuryUpgrades: 33,
      error: null,
      ...over,
    }),
  } as Response;
}

/** Route GETs to the crash list and POSTs to the ingest endpoint. */
function routedFetch(crash = mockCrashResponse(), ingestRes = mockIngestResponse()) {
  return vi.fn(async (url: unknown, init?: RequestInit) =>
    init?.method === "POST" || String(url).includes("/ingest") ? ingestRes : crash
  );
}

/**
 * A crash-query response, WITH the per-band study-area totals the route counts.
 *
 * The totals default to the drawn features' own mix, which keeps every test
 * written before they existed meaning what it meant. They are NOT how the page
 * derives its KSI headline from the dots — that is the defect
 * `safety-headline-total-is-counted-not-drawn.test.tsx` exists for, and it
 * deliberately feeds totals that disagree with the drawn slice.
 */
function mockCrashResponse(
  features: unknown[] = [],
  matchedCount = features.length,
  undrawableCount = 0,
  severityTotals: Record<string, number> | null = countDrawnSeverities(features)
) {
  return {
    ok: true,
    json: async () => ({
      type: "FeatureCollection",
      features,
      returnedCount: features.length,
      matchedCount,
      matchedCountIsExact: true,
      undrawableCount,
      severityTotals,
      truncated: features.length + undrawableCount < matchedCount,
      limit: 2000,
    }),
  } as Response;
}

/** Every declared band, counted off a fixture's features. Never a missing band. */
function countDrawnSeverities(features: unknown[]): Record<string, number> {
  const counts = Object.fromEntries(CRASH_SEVERITY_BANDS.map((band) => [band, 0]));
  for (const feature of features) {
    const severity = (feature as { properties?: { severity?: string } }).properties?.severity;
    if (severity && severity in counts) counts[severity] += 1;
  }
  return counts;
}

describe("SafetyWorkspace coverage disclosure", () => {
  it("keeps a late response for an older acquisition from replacing the new count", async () => {
    let resolveOld: (value: Response) => void = () => { throw new Error("old request not started"); };
    let oldSignal: AbortSignal | undefined;
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: string, options?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/ingest")) return Promise.resolve(mockIngestResponse());
      if (url.includes("ingestId=ingest-1")) {
        oldSignal = options?.signal ?? undefined;
        return new Promise<Response>((resolve) => { resolveOld = resolve; });
      }
      return Promise.resolve(mockCrashResponse([], 9, 0, { ...countDrawnSeverities([]), fatal: 9 }));
    }));
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ severityCompleteness: "kabco_full" })} studyArea={seededStudyArea()} />);
    await waitFor(() => expect(oldSignal).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    expect(await screen.findByText("9 fatal or serious-injury crashes")).toBeInTheDocument();
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => { resolveOld(mockCrashResponse()); });
    expect(screen.getByText("9 fatal or serious-injury crashes")).toBeInTheDocument();
    expect(urls.filter((url) => url.includes("ingestId=ingest-1"))).toHaveLength(1);
    expect(urls.some((url) => url.includes("ingestId=ingest-9"))).toBe(true);
  });
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => mockCrashResponse()) as unknown as typeof fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("restores the stored source and its filters on a fresh place search", async () => {
    const result = { ...await mockCrashResponse([], 13752).json(), acquisition: ingest({
      dimensionCoverage: { lighting: { support: "not_supplied" } },
    }) };
    const fetchMock = routedFetch({ ok: true, json: async () => result } as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea();
    const filters = screen.getByLabelText("Crash filters");
    await within(filters).findByRole("button", { name: "Fatal (0)" });
    expect(filters).toHaveTextContent(/does not record lighting/i);
    expect(screen.getByLabelText("Crash data coverage")).toHaveTextContent(/1,180 reported/);
    expect(fetchMock.mock.calls[0][0]).toContain("matchArea=true");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(filters).getByRole("button", { name: "Fatal (0)" }));
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("ingestId=ingest-1"));
  });

  it("starts a newly picked area with nothing stored without an alert or a count of zero", async () => {
    const nothingStored = { ...await mockCrashResponse().json(), severityTotals: null, acquisition: null };
    const fetchMock = routedFetch({ ok: true, json: async () => nothingStored } as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea();
    await waitFor(() => expect(fetchMock.mock.calls[0]?.[0]).toContain("matchArea=true"));
    const coverage = screen.getByLabelText("Crash data coverage");
    await waitFor(() => expect(screen.queryByText(/Loading crashes/)).toBeNull());
    expect(coverage).toHaveTextContent("No crash data has been retrieved for this study area yet");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Showing 0 of 0|No crash acquisition/)).toBeNull();
    expect(screen.getByLabelText("Crash filters")).toHaveTextContent(/nothing to filter/i);
    expect(screen.getByText("Retrieve crashes for this area first.")).toBeInTheDocument();
    // An import that exists but is incomplete still raises its warning.
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ...nothingStored, acquisition: undefined, custodyWarning: "Missing records are not zero." }) } as Response);
    selectStudyArea("tx-county");
    expect(await screen.findByRole("alert")).toHaveTextContent("Missing records are not zero.");
  });

  it("restores the selected place and years after retrieval in the same tab and workspace only", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);
    const workspace = <SafetyWorkspace canWriteReports workspaceId="ws-1" actorId="planner" latestIngest={null} />;
    const first = render(workspace);
    selectStudyArea();
    fireEvent.change(screen.getByLabelText("Years of crashes to retrieve"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Retrieve crash data" }));
    await screen.findByTestId("safety-years-requested");
    first.unmount();
    fetchMock.mockClear();
    const other = render(<SafetyWorkspace canWriteReports workspaceId="ws-2" actorId="planner" latestIngest={null} />);
    expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("4");
    expect(fetchMock).not.toHaveBeenCalled();
    other.unmount();
    const inherited = render(<SafetyWorkspace canWriteReports workspaceId="ws-1" actorId="planner" latestIngest={null}
      studyArea={{ ...seededStudyArea(), corridorText: seededStudyArea().corridorText.replaceAll("-121.3", "-121.2") }} />);
    fireEvent.click(screen.getByRole("button", { name: /Reopen 06057/ }));
    expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("5");
    inherited.unmount();
    fetchMock.mockClear();
    render(workspace);
    expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("5");
    expect(fetchMock.mock.calls[0][0]).toContain("roadContextCountry=US");
    expect(fetchMock.mock.calls[0][0]).toContain("matchArea=true");
    sessionStorage.removeItem("openplan:safety:planner:ws-1:");
  });

  it("shows reported AND mappable counts, never just the smaller one", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} studyArea={seededStudyArea()} />);

    await waitFor(() => {
      // Scoped to the header pairing. The geocoding disclosure below also names
      // the reported total, and a bare /1,180 reported/ would now match both.
      expect(screen.getByText(/1,180 reported ·/)).toBeInTheDocument();
    });
    expect(screen.getByText(/1,089 mappable/)).toBeInTheDocument();
  });

  it.each(["Serious injury", "Injury", "Property damage only"])("does not show %s as zero when the source is fatal-only", async (label) => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ severityCompleteness: "fatal_only" })} studyArea={seededStudyArea()} />);
    const choice = await screen.findByRole("button", { name: `${label} (not covered)` });
    expect(choice).toBeDisabled();
    expect(screen.queryByRole("button", { name: `${label} (0)` })).not.toBeInTheDocument();
  });

  it("does not offer a serious-injury zero when the source cannot separate injury severity", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} studyArea={seededStudyArea()} />);
    expect(await screen.findByRole("button", { name: "Serious injury (not covered)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Injury \(/ })).toBeEnabled();
  });

  it("shows that a long retrieval is still active instead of looking hung", async () => {
    const neverFinishes = new Promise<Response>(() => undefined);
    vi.stubGlobal("fetch", vi.fn((url: unknown, init?: RequestInit) =>
      init?.method === "POST" || String(url).includes("/ingest")
        ? neverFinishes
        : Promise.resolve(mockCrashResponse())
    ) as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea();
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(/source is still working/i);
    expect(screen.getByRole("status")).toHaveTextContent(/minute or two/i);
  });

  it("carries the exact project and US place registry context into crash reads", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={null}
        openedForProject={{ id: "project-2", name: "Elm Street" }}
        projects={[
          { id: "project-1", name: "Main Street", status: "active" },
          { id: "project-2", name: "Elm Street", status: "active" },
        ]}
      />
    );
    selectStudyArea();

    await waitFor(() => {
      const requestUrl = fetchMock.mock.calls
        .map(([url]) => String(url))
        .find((url) => url.startsWith("/api/safety/crashes?"));
      expect(requestUrl).toContain("projectId=project-2");
      expect(requestUrl).toContain("roadContextCountry=US");
    });
  });

  it("shows the exact source cutoff and its provenance when the source supplied both", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({
      publishedThrough: "2023-12-31",
      publishedThroughProvenance: {
        sourceUrl: "https://www.nhtsa.gov/press-releases/final-fars",
        label: "NHTSA final annual release",
      },
    })} />);

    expect(screen.getByText(/published data runs through 2023-12-31/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "NHTSA final annual release" })).toHaveAttribute(
      "href",
      "https://www.nhtsa.gov/press-releases/final-fars"
    );
  });

  it("does not infer a cutoff from the requested crash year", () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ yearsRequested: [2025] })} />);
    expect(screen.getByText(/source supplied no exact publication cutoff/i)).toBeInTheDocument();
    expect(screen.queryByText(/published data runs through 2025/)).not.toBeInTheDocument();
  });

  it("labels a historical resource update without claiming crash coverage", () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({
      publishedThrough: "2026-09-05",
      publishedThroughProvenance: {
        basis: "source_metadata",
        label: "Yearly resource last-modified metadata",
        sourceUrl: "https://example.org/resource",
      },
    })} />);
    expect(screen.getByText(/Recorded file update: 2026-09-05/)).toHaveTextContent("not a crash-coverage cutoff");
    expect(screen.queryByText(/published data runs through 2026-09-05/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Yearly resource last-modified metadata" })).toHaveAttribute("href", "https://example.org/resource");
  });

  it("keeps update metadata distinct from coverage in import history", () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} ingestHistory={[{
      ...ingest(), projectId: null, scope: null,
      publishedThrough: "2026-09-05",
      publishedThroughProvenance: { label: "Resource last-modified metadata" },
    }]} />);
    expect(screen.getByLabelText("Import history")).toHaveTextContent("Recorded file update: 2026-09-05");
    expect(screen.getByLabelText("Import history")).toHaveTextContent("not a crash-coverage cutoff");
    // The same two counts, in the coverage card's words, and the result in words.
    expect(screen.getByLabelText("Import history")).toHaveTextContent(/[\d,]+ reported, [\d,]+ mappable/);
    expect(screen.getByLabelText("Import history")).toHaveTextContent("Retrieved");
    expect(screen.getByLabelText("Import history")).not.toHaveTextContent(/ingested|geocoded|\bready\b/);
    expect(screen.queryByText(/published data runs through 2026-09-05/)).not.toBeInTheDocument();
  });

  // Nobody counted where no source covers the area. "0 reported" beside that
  // result would read as a finding that no crashes were reported there.
  it("shows no counts for an import no source covered", () => {
    const uncovered = ingest({ id: "ingest-uncovered", status: "no_coverage", coverageState: "out_of_coverage", crashCount: 0, geocodedCount: 0 });
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={uncovered} ingestHistory={[
      { ...uncovered, projectId: null, scope: null },
      { ...ingest(), projectId: null, scope: null },
    ]} />);
    const [uncoveredRow, retrievedRow] = within(screen.getByLabelText("Import history")).getAllByRole("listitem", { hidden: true });
    expect(uncoveredRow).toHaveTextContent("No source covers it");
    expect(uncoveredRow).not.toHaveTextContent(/reported|mappable/);
    expect(retrievedRow).toHaveTextContent(/[\d,]+ reported, [\d,]+ mappable/);
    // The coverage card above shows the same import, and no zeros either.
    expect(screen.queryByText(/\b0 reported/)).not.toBeInTheDocument();
  });

  it("computes the geocoded share from THIS extract, not from a constant", async () => {
    // The geocoded share is wildly local — 77.7% statewide and 99.6% in one
    // rural county of the same state, probed the same day — so a constant in
    // the caveat would describe almost no real acquisition correctly. Both
    // counts are already on the acquisition row; the sentence is computed.
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);

    await waitFor(() => {
      // 1180 - 1089 = 91 crashes that exist but cannot be mapped, 92.3% mapped.
      expect(
        screen.getByText(/91 of the 1,180 reported crashes in this retrieval carry no coordinates/)
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/92\.3% were mapped/)).toBeInTheDocument();
    expect(screen.getByText(/do not appear on the map/i)).toBeInTheDocument();
  });

  it("says nothing about geocoding when nothing was dropped", async () => {
    // A disclosure that fires on every acquisition trains a reader to skip it.
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({ crashCount: 1180, geocodedCount: 1180 })}
      />
    );
    await waitFor(() => expect(screen.getByText(/1,180 reported ·/)).toBeInTheDocument());
    expect(screen.queryByText(/carry no coordinates/i)).toBeNull();
  });

  it("discloses that a KSI total cannot be derived from this source", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);

    await waitFor(() => {
      expect(screen.getByText(/cannot be derived from it/i)).toBeInTheDocument();
    });
  });

  it("ranks observed KSI concentrations so a planner can identify a location", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ...mockCrashResponse(),
        json: async () => ({
          ...(await mockCrashResponse().json()),
          ksiConcentrations: [
            {
              rank: 1,
              longitude: -123.21,
              latitude: 39.15,
              crashCount: 7,
              fatalCrashCount: 2,
              seriousInjuryCrashCount: 5,
              radiusMeters: 150,
            },
          ],
          ksiEquityTracts: [{
            rank: 1,
            geoid: "06019000100",
            tractName: "Census Tract 1",
            ksiCrashCount: 7,
            fatalCrashCount: 2,
            seriousInjuryCrashCount: 5,
            population: 3500,
            ksiPer100k: 200,
            pctPoverty: 24,
            pctNonwhite: 61,
            pctZeroVehicle: 9,
            areaMedianPctPoverty: 16,
            areaMedianPctNonwhite: 48,
            areaMedianPctZeroVehicle: 7,
          }],
          ksiEquityDemographicSource: { label: "U.S. Census ACS 5-year", vintage: "2023" },
        }),
      })) as unknown as typeof fetch,
    );

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ severityCompleteness: "kabco_full" })} studyArea={seededStudyArea()} />);

    expect(await screen.findByRole("heading", { name: /Highest concentrations of killed or seriously injured/i })).toBeInTheDocument();
    expect(screen.getByText(/7 KSI crashes/i)).toBeInTheDocument();
    expect(screen.getByText(/7 fatal or serious-injury crashes/)).toBeInTheDocument();
    expect(screen.getByText("39.15000, -123.21000")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Show concentration 1 on map/i })).toBeInTheDocument();
    expect(screen.getByText("Community burden screen")).toBeInTheDocument();
    expect(screen.getByText(/Poverty 24.0% \(above area median 16.0%\)/i)).toBeInTheDocument();
    expect(screen.getByText(/not a causal, protected-class, or legal disparity finding/i)).toBeInTheDocument();
  });

  it("states that an empty map is not evidence that no crashes occurred", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea();

    await waitFor(() => {
      expect(
        screen.getByText(/not evidence that no crashes occurred/i)
      ).toBeInTheDocument();
    });
  });

  it.each(["fatal_only", "fatal_injury_only", "", "unknown"])("withholds combined KSI rankings when coverage is %s", async (severityCompleteness) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ...mockCrashResponse(),
      json: async () => ({
        ...(await mockCrashResponse().json()),
        ksiConcentrations: [{ rank: 1, longitude: -123.21, latitude: 39.15,
          crashCount: 7, fatalCrashCount: 7, seriousInjuryCrashCount: 0, radiusMeters: 150 }],
        ksiEquityTracts: [{ rank: 1, geoid: "fixture", tractName: "Fixture tract",
          ksiCrashCount: 7, fatalCrashCount: 7, seriousInjuryCrashCount: 0,
          population: 3500, ksiPer100k: 200, pctPoverty: 24, pctNonwhite: 61,
          pctZeroVehicle: 9, areaMedianPctPoverty: 16, areaMedianPctNonwhite: 48,
          areaMedianPctZeroVehicle: 7 }],
        ksiEquityDemographicSource: { label: "Fixture demographics", vintage: "2023" },
      }),
    })));
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ severityCompleteness })} studyArea={seededStudyArea()} />);
    expect(await screen.findByText(/killed or seriously injured \(KSI\) crashes and community burden are withheld/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Highest observed KSI/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/7 KSI crashes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 serious injury/i)).not.toBeInTheDocument();
    expect(screen.getByText(/^1,180 reported ·/)).toBeInTheDocument();
  });

  it("asks for a study area instead of assuming one, and fetches nothing until then", async () => {
    // Regression guard: this page previously defaulted to a hardcoded Nevada
    // County bbox, which made it useless to every other agency in the country.
    const fetchMock = vi.fn(async () => mockCrashResponse());
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);

    expect(await screen.findByText(/Choose a study area above/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("promises to name the source or the gap, without naming a jurisdiction up front", async () => {
    // This sentence used to read "crash coverage is currently California-only",
    // which was a hardcoded jurisdiction in UI copy AND — once the national
    // read-only adapter became reachable from this page — false. Which sources
    // cover a place is the registry's answer, given per study area.
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    const intro = await screen.findByText(/Choose a study area above/i);
    expect(intro).toHaveTextContent(/names the source that covers your study area/i);
    expect(intro).toHaveTextContent(/tells you plainly when nothing covers it/i);
    expect(intro.textContent ?? "").not.toMatch(/California/i);
  });

  it("sends the derived CCRS county code for a California county selection", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("ca-county"); // GEOID 06057 -> Nevada County -> CCRS 29
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        (c) => String(c[0]).includes("/ingest")
      );
      expect(post).toBeDefined();
      const body = JSON.parse(String((post![1] as RequestInit).body));
      expect(body.countyCode).toBe(29);
      expect(body.bbox.minLon).toBeCloseTo(-121.3);
    });
  });

  it("omits the county code for a city selection, falling back to bbox-only", async () => {
    // A city has no CCRS county code; sending a wrong one would silently filter
    // out real crashes.
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("ca-city");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => String(c[0]).includes("/ingest"));
      expect(post).toBeDefined();
      expect(JSON.parse(String((post![1] as RequestInit).body)).countyCode).toBeUndefined();
    });
  });

  it("omits the county code for an out-of-state county", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county"); // Harris County, TX
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => String(c[0]).includes("/ingest"));
      expect(post).toBeDefined();
      expect(JSON.parse(String((post![1] as RequestInit).body)).countyCode).toBeUndefined();
    });
  });

  it("explains an out-of-coverage study area rather than showing a bare empty map", async () => {
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({
          coverageState: "out_of_coverage",
          status: "no_coverage",
          crashCount: 0,
          geocodedCount: 0,
          checkedSourceLabels: ["Source A", "Source B"],
        })}
      />
    );

    await waitFor(() => {
      // Scoped to what was CHECKED. The old sentence claimed no *registered*
      // source covered the area, which the read-only registry routinely refuted.
      expect(
        screen.getByText(/none of the crash sources checked for this study area covers it/i)
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Sources checked for this study area: Source A, Source B/i)).toBeInTheDocument();
    expect(screen.getByText(/not evidence that no crashes occurred/i)).toBeInTheDocument();
  });

  // KI-2026-11-02-023 and KI-2026-11-16-063: a failed retrieval used to print
  // "0 reported", zero-count filters and the reason last.
  it("shows one message and Try again for a failed retrieval, never its zeros", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        studyArea={seededStudyArea()}
        latestIngest={ingest({
          id: "ingest-failed",
          status: "failed",
          coverageState: "source_unavailable",
          fetchError: "data.ca.gov unreachable",
          crashCount: 0,
          geocodedCount: 0,
          createdAt: "2026-12-20T18:30:00.000Z",
        })}
        calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
      />
    );

    const failure = await screen.findByTestId("safety-retrieval-failed");
    expect(failure).toHaveTextContent("Crash data could not be retrieved.");
    expect(failure).toHaveTextContent("data.ca.gov unreachable");
    expect(failure).toHaveTextContent("Tried Dec 20, 2026, 12:30 PM CST.");
    const sidebar = screen.getByTestId("safety-sidebar");
    expect(sidebar).not.toHaveTextContent(/\b0 reported/);
    expect(sidebar).not.toHaveTextContent(/Fatal \(0\)/);
    expect(sidebar).not.toHaveTextContent(/Showing 0 of/);
    expect(sidebar).not.toHaveTextContent(/No crashes loaded/);
    expect(sidebar).not.toHaveTextContent(/could not be reached/);
    expect(screen.queryByRole("button", { name: /export/i })).toBeNull();
    // The failed attempt holds no crashes, so none are asked for.
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/safety/crashes?"))).toBe(false);

    fireEvent.click(within(failure).getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/ingest"))).toBe(true)
    );
    // The retry succeeded, so the failure is gone and the counts are real.
    await waitFor(() => expect(screen.queryByTestId("safety-retrieval-failed")).toBeNull());
    expect(screen.getByText(/1,180 reported ·/)).toBeInTheDocument();
  });

  it("keeps the earlier crashes for the same area when a newer attempt failed", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        studyArea={seededStudyArea()}
        latestIngest={ingest({
          id: "ingest-failed",
          status: "failed",
          coverageState: "source_unavailable",
          fetchError: "FARS 2023 did not arrive within 40 seconds",
          crashCount: 0,
          geocodedCount: 0,
          createdAt: "2026-12-20T18:30:00.000Z",
        })}
        lastGoodIngest={ingest({ id: "ingest-good", createdAt: "2026-11-02T15:00:00.000Z" })}
        calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
      />
    );

    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText(/1,180 reported ·/)).toBeInTheDocument();
    const failure = within(coverage).getByTestId("safety-retrieval-failed");
    expect(failure).toHaveTextContent("FARS 2023 did not arrive within 40 seconds");
    expect(failure).toHaveTextContent(
      "Still showing the crashes retrieved Nov 2, 2026, 9:00 AM CST."
    );
    expect(coverage).not.toHaveTextContent(/\b0 reported/);
    // The crashes on the map are the earlier acquisition's, by id.
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=ingest-good"))).toBe(true)
    );
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=ingest-failed"))).toBe(false);
  });

  it("keeps the crashes on screen when a retry fails", async () => {
    const fetchMock = routedFetch(
      mockCrashResponse(),
      mockIngestResponse({
        ingestId: "ingest-failed",
        status: "failed",
        coverageState: "source_unavailable",
        crashCount: 0,
        geocodedCount: 0,
        error: "data.ca.gov unreachable",
      })
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" studyArea={seededStudyArea()} latestIngest={ingest()} />);

    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    const failure = await screen.findByTestId("safety-retrieval-failed");
    expect(failure).toHaveTextContent("data.ca.gov unreachable");
    expect(within(failure).getByText("data.ca.gov unreachable")).not.toBeVisible();
    const alert = screen.getByRole("alert");
    expect(alert.closest("header")).toContainElement(screen.getByRole("button", { name: /Retrieve crash data/i }));
    expect(alert).toHaveTextContent(/try again/i);
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText(/1,180 reported ·/)).toBeInTheDocument();
    expect(coverage).not.toHaveTextContent(/\b0 reported/);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=ingest-failed"))).toBe(false);
  });

  it("does not blame the source when the crashes could not be saved", async () => {
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({
          status: "failed",
          coverageState: "source_unavailable",
          fetchError: `${CRASH_SAVE_FAILURE_PREFIX}write refused`,
          crashCount: 0,
          geocodedCount: 0,
        })}
      />
    );

    const failure = await screen.findByTestId("safety-retrieval-failed");
    expect(failure).toHaveTextContent("The source answered, but the crashes could not be saved.");
    expect(failure).toHaveTextContent("write refused");
    expect(failure).not.toHaveTextContent(/could not be (retrieved|reached)/);
    expect(screen.getByTestId("safety-sidebar")).not.toHaveTextContent(/could not be reached/);
  });

  it("lists a failed or unfinished attempt in the history without zero counts", () => {
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={null}
        ingestHistory={[{
          id: "ingest-failed",
          projectId: null,
          sourceLabel: "Source A",
          coverageState: "source_unavailable",
          status: "failed",
          crashCount: 0,
          geocodedCount: 0,
          yearsRequested: [2024],
          scope: null,
          createdAt: "2026-12-20T18:30:00.000Z",
        }, {
          // Stopped at the time limit, so its row never left "fetching".
          id: "ingest-unfinished",
          projectId: null,
          sourceLabel: "Source A",
          coverageState: "source_unavailable",
          status: "fetching",
          crashCount: 0,
          geocodedCount: 0,
          yearsRequested: [2024],
          scope: null,
          createdAt: "2026-12-19T18:30:00.000Z",
        }]}
      />
    );
    const history = screen.getByLabelText("Import history");
    // Said in words, never as the stored status value.
    expect(history).toHaveTextContent("Failed");
    expect(history).toHaveTextContent("Not finished");
    expect(history).not.toHaveTextContent(/fetching|\b0 reported/);
  });

  // The host stops a retrieval at the route's time limit without marking its
  // row, so the next page load finds it still "fetching".
  describe("a retrieval whose row never finished", () => {
    const unfinished = (over: Partial<SafetyIngestSummary> = {}) =>
      ingest({
        id: "ingest-unfinished",
        status: "fetching",
        crashCount: 0,
        geocodedCount: 0,
        createdAt: "2026-12-20T18:30:00.000Z",
        ...over,
      });

    it("keeps the earlier crashes on screen and offers Try again once it is overdue", async () => {
      const fetchMock = routedFetch();
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(
        <SafetyWorkspace canWriteReports
          workspaceId="ws-1"
          studyArea={seededStudyArea()}
          latestIngest={unfinished()}
          lastGoodIngest={ingest({ id: "ingest-good", createdAt: "2026-11-02T15:00:00.000Z" })}
          calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
        />
      );

      const coverage = screen.getByLabelText("Crash data coverage");
      const note = within(coverage).getByTestId("safety-retrieval-unfinished");
      expect(note).toHaveTextContent(
        "A retrieval started Dec 20, 2026, 12:30 PM CST and has not finished."
      );
      expect(note).toHaveTextContent(
        "Still showing the crashes retrieved Nov 2, 2026, 9:00 AM CST."
      );
      expect(within(coverage).getByText(/1,180 reported ·/)).toBeInTheDocument();
      expect(coverage).not.toHaveTextContent(/\b0 reported/);
      expect(screen.queryByTestId("safety-retrieval-failed")).toBeNull();
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=ingest-good"))).toBe(true)
      );
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=ingest-unfinished"))).toBe(false);

      // Days old, so far past the route's limit.
      fireEvent.click(await within(note).findByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.queryByTestId("safety-retrieval-unfinished")).toBeNull());
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/ingest"))).toBe(true);
    });

    it("shows one message and no zeros, filters or export when it is the only attempt", async () => {
      const fetchMock = routedFetch();
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" studyArea={seededStudyArea()} latestIngest={unfinished()} />);

      const note = screen.getByTestId("safety-retrieval-unfinished");
      expect(note).toHaveTextContent(/A retrieval started .* and has not finished\./);
      expect(note).not.toHaveTextContent(/Still showing/);
      const sidebar = screen.getByTestId("safety-sidebar");
      expect(sidebar).not.toHaveTextContent(/\b0 reported/);
      expect(sidebar).not.toHaveTextContent(/Fatal \(0\)/);
      expect(sidebar).not.toHaveTextContent(/Showing 0 of/);
      expect(screen.queryByRole("button", { name: /export/i })).toBeNull();
      expect(await within(note).findByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/safety/crashes?"))).toBe(false);
    });

    it("does not offer Try again while the retrieval may still be running", async () => {
      vi.stubGlobal("fetch", routedFetch() as unknown as typeof fetch);
      const startedMsAgo = (CRASH_RETRIEVAL_TIME_LIMIT_SECONDS - 30) * 1000;
      render(
        <SafetyWorkspace canWriteReports
          workspaceId="ws-1"
          studyArea={seededStudyArea()}
          latestIngest={unfinished({ createdAt: new Date(Date.now() - startedMsAgo).toISOString() })}
        />
      );
      const note = screen.getByTestId("safety-retrieval-unfinished");
      // Long enough for an overdue row's timer to have fired.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
      expect(within(note).queryByRole("button", { name: "Try again" })).toBeNull();
      expect(note).toHaveTextContent("Reload to check.");
    });
  });

  it("offers no Try again to a member who may not store crashes", async () => {
    // What the retrieval really answers a viewer where crashes are stored.
    const refusal = await ingestCrashesForStudyArea({
      service: {} as never,
      workspaceId: "ws-1",
      bbox: { minLon: -121.3, minLat: 39.1, maxLon: -120.3, maxLat: 39.6 },
      stateFips: ["06"],
      years: [2025],
      mayStore: false,
    });
    expect(refusal).toMatchObject({ status: "failed", ingestId: null, error: CRASH_STORE_NEEDS_WRITE_ACCESS });
    const fetchMock = routedFetch(mockCrashResponse(), { ok: true, json: async () => refusal } as Response);
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);

    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    const failure = await screen.findByTestId("safety-retrieval-failed");
    expect(failure).toHaveTextContent("Ask an editor to run the acquisition.");
    expect(within(failure).queryByRole("button", { name: "Try again" })).toBeNull();
    // The button is replaced by who can do it, and the keyboard goes there.
    expect(screen.queryByRole("button", { name: /Retrieve crash data/i })).toBeNull();
    await waitFor(() => expect(screen.getByText("Ask an editor to retrieve and save the crashes.")).toHaveFocus());
  });

  it("recognizes saved crashes returned for a viewer without an initial import", async () => {
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse([], 4)));
    render(<SafetyWorkspace canWriteReports={false} workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
    expect(await screen.findByText("See the saved crash results below.")).toBeInTheDocument();
    expect(screen.queryByText("Ask an editor to retrieve and save the crashes.")).toBeNull();
  });

  it("offers a read-only member no retrieval, because the server would refuse it", async () => {
    vi.stubGlobal("fetch", routedFetch() as unknown as typeof fetch);
    const view = render(<SafetyWorkspace canWriteReports={false} workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
    expect(screen.queryByRole("button", { name: /Retrieve crash data/i })).toBeNull();
    expect(screen.getByText("Ask an editor to retrieve and save the crashes.")).toBeInTheDocument();
    expect(screen.queryByText(/retrieval button/)).toBeNull();
    view.unmount();

    const stored = (status: string): SafetyIngestSummary => ({
      id: "ingest-1", sourceId: "ccrs-ca", sourceLabel: "CCRS", attribution: null, coverageState: "covered", severityCompleteness: "fatal_injury_only",
      status, crashCount: 0, geocodedCount: 0, truncated: false, yearsRequested: [2025], publishedThrough: null, publishedThroughProvenance: null,
      fetchError: null, createdAt: "2026-01-01T00:00:00Z", dimensionCoverage: null,
    });
    const own = render(<SafetyWorkspace canWriteReports={false} workspaceId="ws-1" latestIngest={stored("ready")} studyArea={seededStudyArea()} />);
    expect(screen.queryByRole("button", { name: /Retrieve crash data|Try again/i })).toBeNull();
    expect(screen.queryByLabelText("Years of crashes to retrieve")).toBeNull();
    expect(screen.queryByText("Ask an editor to retrieve and save the crashes.")).toBeNull();
    expect(screen.getByText("See the saved crash results below.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "pick-far-county" }));
    expect(screen.queryByRole("button", { name: /Retrieve crash data/i })).toBeNull();
    own.unmount();

    // No source covers this area, so an editor could not retrieve it either.
    render(<SafetyWorkspace canWriteReports={false} workspaceId="ws-1" latestIngest={stored("no_coverage")} studyArea={seededStudyArea()} />);
    expect(screen.queryByRole("button", { name: /Retrieve crash data/i })).toBeNull();
    expect(screen.queryByText("Ask an editor to retrieve and save the crashes.")).toBeNull();
  });

  it("tells a read-only member to choose an area for its saved crashes, never to retrieve them", async () => {
    vi.stubGlobal("fetch", routedFetch() as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports={false} workspaceId="ws-1" latestIngest={null} />);
    expect(screen.getByText("Choose a study area above to see its saved crashes.")).toBeInTheDocument();
    const sidebar = screen.getByTestId("safety-sidebar");
    expect(sidebar).toHaveTextContent("Choose a study area first.");
    expect(document.body.textContent).not.toMatch(/to retrieve reported crashes|retrieve crashes first|Retrieve crashes/);
  });

  // KI-2026-11-02-025: the window was fixed at four years.
  describe("how many years are retrieved", () => {
    const postedYears = (fetchMock: ReturnType<typeof routedFetch>) => {
      const post = fetchMock.mock.calls.find(([url]) => String(url).includes("/ingest"));
      return post ? (JSON.parse(String((post[1] as RequestInit).body)).years as number[]) : null;
    };

    it("asks for the shared four years unless the planner chooses more", async () => {
      const fetchMock = routedFetch();
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
      expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("4");
      fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
      await waitFor(() => expect(postedYears(fetchMock)).toEqual(recentCrashYears()));
    });

    it("posts five years when five is chosen, and names them with the ones that came back empty", async () => {
      const five = recentCrashYears(new Date(), 5);
      const answered = [five[1], five[2]];
      const fetchMock = routedFetch(mockCrashResponse(), mockIngestResponse({ yearsCovered: answered }));
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
      fireEvent.change(screen.getByLabelText("Years of crashes to retrieve"), { target: { value: "5" } });
      fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
      await waitFor(() => expect(postedYears(fetchMock)).toEqual(five));

      const coverage = screen.getByLabelText("Crash data coverage");
      expect(await within(coverage).findByTestId("safety-years-requested")).toHaveTextContent(
        `Years requested: ${[...five].sort((a, b) => a - b).join(", ")}.`
      );
      const silent = [five[0], five[3], five[4]];
      expect(coverage).toHaveTextContent(`Records came back for ${answered.join(", ")}`);
      expect(coverage).toHaveTextContent(`The source returned nothing for ${silent.join(", ")}.`);
    });

    // A federal file that misses its deadline leaves its year out, and the
    // acquisition still ends as ready. Only the file receipts say so.
    const receipts = (years: number[], failedYear: number) => ({
      sourceFiles: years.map((year) =>
        year === failedYear
          ? { year, sourceUrl: `https://example.test/${year}.zip`, status: "failed", failure: "the file was not delivered within 40 s" }
          : { year, sourceUrl: `https://example.test/${year}.zip`, status: "read", failure: null }
      ),
    });

    it("says a year's file could not be read, and never that the source returned nothing for it", async () => {
      const five = recentCrashYears(new Date(), 5);
      const [newest, , , , oldest] = five;
      // The oldest year's file failed; the newest answered with no crashes here.
      const answered = [five[1], five[2], five[3]];
      const fetchMock = routedFetch(
        mockCrashResponse(),
        mockIngestResponse({ yearsCovered: answered, publishedThroughProvenance: receipts(five, oldest) })
      );
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
      fireEvent.change(screen.getByLabelText("Years of crashes to retrieve"), { target: { value: "5" } });
      fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

      const coverage = screen.getByLabelText("Crash data coverage");
      const notRead = await within(coverage).findByTestId("safety-years-not-read");
      expect(notRead).toHaveTextContent(
        `The file for ${oldest} could not be read, so ${oldest} is not in these counts.`
      );
      expect(notRead).toHaveTextContent("Reason: the file was not delivered within 40 s.");
      // The year that did answer empty keeps its own sentence, without the
      // year that was never read.
      expect(coverage).toHaveTextContent(`The source returned nothing for ${newest}. That may mean`);
      expect(coverage).not.toHaveTextContent(new RegExp(`returned nothing for[^.]*${oldest}`));
    });

    it("still says so after a reload, and Try again asks for the same years", async () => {
      const five = recentCrashYears(new Date(), 5);
      const oldest = five[4];
      const fetchMock = routedFetch();
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(
        <SafetyWorkspace canWriteReports
          workspaceId="ws-1"
          studyArea={seededStudyArea()}
          latestIngest={ingest({ yearsRequested: five, publishedThroughProvenance: receipts(five, oldest) })}
        />
      );
      const coverage = screen.getByLabelText("Crash data coverage");
      expect(within(coverage).getByTestId("safety-years-requested")).toBeInTheDocument();
      const notRead = within(coverage).getByTestId("safety-years-not-read");
      expect(notRead).toHaveTextContent(
        `The file for ${oldest} could not be read, so ${oldest} is not in these counts.`
      );
      expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("5");
      fireEvent.click(within(notRead).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(postedYears(fetchMock)).toEqual(five));
    });

    it("offers one Try again when a newer attempt failed over crashes with an unread year", () => {
      const five = recentCrashYears(new Date(), 5);
      render(
        <SafetyWorkspace canWriteReports
          workspaceId="ws-1"
          studyArea={seededStudyArea()}
          latestIngest={ingest({ id: "ingest-failed", status: "failed", fetchError: "source timed out", crashCount: 0, geocodedCount: 0 })}
          lastGoodIngest={ingest({ id: "ingest-good", yearsRequested: five, publishedThroughProvenance: receipts(five, five[4]) })}
        />
      );
      const coverage = screen.getByLabelText("Crash data coverage");
      expect(within(coverage).getByTestId("safety-years-not-read")).toHaveTextContent(`The file for ${five[4]} could not be read`);
      expect(within(coverage).getAllByRole("button", { name: "Try again" })).toHaveLength(1);
    });

    it("says nothing about unread files when every file was read", () => {
      const five = recentCrashYears(new Date(), 5);
      render(
        <SafetyWorkspace canWriteReports
          workspaceId="ws-1"
          studyArea={seededStudyArea()}
          latestIngest={ingest({ yearsRequested: five, publishedThroughProvenance: receipts(five, 0) })}
        />
      );
      expect(screen.queryByTestId("safety-years-not-read")).toBeNull();
      // A finished five-year retrieval does not move the default.
      expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("4");
    });

    it("starts Try again from the years a failed attempt asked for", async () => {
      const five = recentCrashYears(new Date(), 5);
      const fetchMock = routedFetch();
      vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
      render(
        <SafetyWorkspace canWriteReports
          workspaceId="ws-1"
          studyArea={seededStudyArea()}
          latestIngest={ingest({ id: "ingest-failed", status: "failed", fetchError: "source timed out", crashCount: 0, geocodedCount: 0, yearsRequested: five })}
        />
      );
      expect(screen.getByLabelText("Years of crashes to retrieve")).toHaveValue("5");
      fireEvent.click(within(screen.getByTestId("safety-retrieval-failed")).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(postedYears(fetchMock)).toEqual(five));
    });

    it.each([
      [500, /could not save the crash data/i],
      [0, /check your connection/i],
      [403, /permission to save crashes/i],
      [400, /check the study boundary/i],
      [409, /area does not match this project/i],
    ] as const)("keeps the last result and gives plain retry advice on error %s", async (status, advice) => {
      vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
        if (init?.method !== "POST") return mockCrashResponse();
        if (!status) throw new TypeError("Failed to fetch");
        return { ok: false, status, json: async () => ({ error: "database raw error" }) };
      }));
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} studyArea={seededStudyArea()} />);
      fireEvent.click(screen.getByRole("button", { name: "Retrieve crash data" }));
      const notice = await screen.findByText(advice);
      expect(notice).toHaveAttribute("role", "alert");
      expect(screen.queryByText(/database raw error|Failed to fetch/)).toBeNull();
      expect(screen.getByText(/1,180 reported ·/)).toBeInTheDocument();
    });

    it("links to the project when the project has no study area to match", async () => {
      vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), {
        ok: false, status: 409, json: async () => ({ areaMatch: "no_project_area", error: "raw" }),
      } as Response) as unknown as typeof fetch);
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()}
        projects={[{ id: "project-9", name: "Main Street", status: "active" }]} openedForProject={{ id: "project-9", name: "Main Street" }} />);
      fireEvent.click(screen.getByRole("button", { name: "Retrieve crash data" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("This project has no study area yet.");
      expect(screen.getByRole("link", { name: "Set the project’s study area" })).toHaveAttribute("href", "/projects/project-9#project-identity");
    });

    it("says a retrieval ran out of time and what to change", async () => {
      // The host's timeout page is not JSON.
      const timedOut = { ok: false, status: 504, json: async () => { throw new SyntaxError("Unexpected token"); } } as unknown as Response;
      vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), timedOut) as unknown as typeof fetch);
      render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
      fireEvent.change(screen.getByLabelText("Years of crashes to retrieve"), { target: { value: "5" } });
      fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
      const notice = await screen.findByText("The retrieval ran out of time. Try fewer years.");
      expect(notice).toHaveAttribute("role", "alert");
      expect(notice.closest("header")).toContainElement(screen.getByRole("button", { name: "Retrieve crash data" }));
      // Four is the shortest choice, so there the advice is the area.
      fireEvent.change(screen.getByLabelText("Years of crashes to retrieve"), { target: { value: "4" } });
      fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
      expect(await screen.findByText("The retrieval ran out of time. Try a smaller area.")).toBeInTheDocument();
      expect(screen.queryByText(/Unexpected token/)).toBeNull();
    });
  });

  it("says crash, not crashes, for one fatal or serious-injury crash", async () => {
    const features = [
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "fatal" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "injury" } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => mockCrashResponse(features)) as unknown as typeof fetch
    );
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({ severityCompleteness: "kabco_full" })}
        studyArea={seededStudyArea()}
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId("safety-ksi-headline-label")).toHaveTextContent(/^1 fatal or serious-injury crash \(/);
    });
  });

  it("shows a severe-crash total only when the source could separate serious injury", async () => {
    const features = [
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "fatal" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "severe_injury" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "injury" } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => mockCrashResponse(features)) as unknown as typeof fetch
    );

    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({ severityCompleteness: "kabco_full" })}
        studyArea={seededStudyArea()}
      />
    );

    await waitFor(() => {
      // fatal (1) + serious injury (1) = 2; the plain injury crash is excluded.
      const headline = screen.getByTestId("safety-ksi-headline");
      expect(headline).toHaveTextContent(/2 fatal or serious-injury crashes/);
      expect(headline).toHaveTextContent(/crash records.*not people killed or injured/i);
      expect(headline).not.toHaveTextContent(/^2 killed or seriously injured/);
    });
  });

  it("shows no KSI figure — not a zero — when serious injury is not separable", async () => {
    // A "0 KSI" here would read as "no serious injuries occurred", which the
    // source cannot support.
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({ severityCompleteness: "fatal_injury_only" })}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/cannot be derived from it/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/killed or seriously injured/i)).not.toBeInTheDocument();
  });

  it("survives a malformed ingest response instead of white-screening", async () => {
    // The banner renders these counts directly; an absent field previously threw
    // on .toLocaleString() and took the whole page down.
    vi.stubGlobal(
      "fetch",
      routedFetch(mockCrashResponse(), { ok: true, json: async () => ({}) } as Response) as unknown as typeof fetch
    );

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea();
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    // A response with no status is a failed attempt, said once, with no
    // zero counts standing in for a result.
    const failure = await screen.findByTestId("safety-retrieval-failed");
    expect(failure).toHaveTextContent("Crash data could not be retrieved.");
    expect(screen.getByTestId("safety-sidebar")).not.toHaveTextContent(/\b0 reported/);
  });

  it("uses the severity completeness the ingest actually reported", async () => {
    // Previously hardcoded to fatal_injury_only, so a successful KSI enrichment
    // stayed invisible until a page reload.
    const features = [
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "fatal" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] }, properties: { severity: "severe_injury" } },
    ];
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(features)) as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea();
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    await waitFor(() => {
      expect(screen.getByText(/2 fatal or serious-injury crashes/)).toBeInTheDocument();
    });
  });

  /**
   * THE PATH TO THE UNIT.
   *
   * The response driving these tests is NOT hand-written. It is produced by
   * calling the real `ingestCrashesForStudyArea` against a study area SEARCHED
   * for with the registry's own `covers()` predicates — a place a registered
   * adapter serves but `safety_crashes.source_id` will not admit. A described
   * fixture would only prove the renderer; this proves the shape the server
   * actually emits arrives on screen.
   */
  async function realReadOnlyResponse(records: CrashRecord[], resourceUpdates?: import("@/lib/safety/sources/types").CrashResourceUpdates) {
    const probe = findReadOnlyOnlyStudyArea();
    expect(probe, "no read-only crash source covers anywhere — the lane is unreachable").not.toBeNull();

    const spy = vi.spyOn(probe!.adapter, "fetch").mockResolvedValue({
      records,
      matchedTotal: records.length + 3, // some reported crashes are ungeocoded
      geocodedTotal: records.length,
      yearsCovered: [2024],
      truncated: false,
      resourceUpdates,
    });

    const service = {
      from: () => ({
        insert: () => ({ select: () => ({ single: async () => ({ data: { id: "i" }, error: null }) }) }),
        update: () => ({ eq: async () => ({ error: null }) }),
        upsert: async () => ({ error: null }),
      }),
    };

    const result = await ingestCrashesForStudyArea({
      service: service as never,
      workspaceId: "ws-1",
      bbox: probe!.bbox,
      years: [2024, 2023],
    });
    spy.mockRestore();

    expect(result.status, "the lane did not produce a read-only result to render").toBe("read_only");
    return { ok: true, json: async () => result } as Response;
  }

  function liveRecord(over: Partial<CrashRecord> = {}): CrashRecord {
    return {
      externalId: "case-1",
      collisionDate: "2024-05-06",
      collisionYear: 2024,
      severity: "fatal",
      killedCount: 1,
      injuredCount: 0,
      pedestrianInvolved: false,
      bicyclistInvolved: false,
      motorcyclistInvolved: false,
      collisionType: "rear_end",
      lighting: "daylight",
      weather: "clear",
      sourceAttributes: {},
      latitude: 1,
      longitude: 2,
      ...over,
    };
  }

  it("renders live crashes for an area no storable source covers, and says they were not saved", async () => {
    const response = await realReadOnlyResponse([liveRecord({ externalId: "a" }), liveRecord({ externalId: "b" })]);
    const fetchMock = routedFetch(mockCrashResponse(), response);
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    // The counts the source reported, both of them.
    await waitFor(() => expect(screen.getByText(/5 reported/)).toBeInTheDocument());
    // Reported AND mappable, both, in the coverage banner — three of the five
    // crashes the source reported carry no coordinates and cannot be plotted.
    expect(screen.getByText(/5 reported/)).toHaveTextContent(/2 mappable/);
    // The points are on screen…
    expect(screen.getByText(/Showing 2 of 2 mappable crashes from this live read/i)).toBeInTheDocument();
    // …and the page says what they are NOT.
    expect(screen.getByText(/Live read \(not saved\)/i)).toBeInTheDocument();
    expect(screen.getByText(/were not saved into this workspace/i)).toBeInTheDocument();
  });

  it("carries file updates through the real live-read producer without claiming coverage", async () => {
    const response = await realReadOnlyResponse([liveRecord()], {
      basis: "resource_updates", sourceUrl: "https://example.org/files", label: "Source file updates",
      retrievedAt: "2026-09-05T00:00:00Z",
      resources: [{ resourceId: "annual", year: 2024, lastModified: null }],
    });
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response));
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => expect(screen.getByText(/2024: update date unavailable/)).toHaveTextContent("not a crash-coverage cutoff"));
    expect(screen.queryByText(/published data runs through/)).not.toBeInTheDocument();
  });

  it("does not claim an acquisition happened when nothing was stored", async () => {
    // A live read writes no `safety_crash_ingests` row, so an entry in the
    // acquisition history would send a planner looking for data no table holds.
    const response = await realReadOnlyResponse([liveRecord()]);
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response) as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    await waitFor(() => expect(screen.getByText(/Live read \(not saved\)/i)).toBeInTheDocument());
    expect(screen.queryByLabelText(/Acquisition history/i)).not.toBeInTheDocument();
  });

  it("shows no KSI figure for a fatality census, and says why", async () => {
    // Every record from a fatality census is fatal, so a naive KSI would equal
    // the fatal count and read as "no serious injuries occurred" — from a source
    // that never recorded an injury.
    //
    // WHAT THIS TEST PROVES, precisely: the fatality-census caveat renders and
    // no KSI figure appears. Deleting the caveat fails it. It does NOT isolate
    // the `activeCompleteness` expression — mutating that to read the stale
    // acquisition's `kabco_full` left this green, because the KSI block lives
    // inside the acquisition branch of the banner and a live read renders the
    // other branch. The protection there is structural, not conditional.
    const response = await realReadOnlyResponse([liveRecord({ externalId: "a" })]);
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response) as unknown as typeof fetch);

    render(
      // A stale CCRS acquisition is deliberately present, so a regression that
      // let it describe the live points would have something to describe.
      <SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ severityCompleteness: "kabco_full" })} />
    );
    selectStudyArea("tx-county");
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    await waitFor(() => expect(screen.getByText(/fatality census/i)).toBeInTheDocument());
    expect(screen.queryByText(/killed or seriously injured/i)).not.toBeInTheDocument();
  });

  it("keeps the severity and mode filters live for crashes that never touched the database", async () => {
    const response = await realReadOnlyResponse([
      liveRecord({ externalId: "a", pedestrianInvolved: true }),
      liveRecord({ externalId: "b" }),
    ]);
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response) as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    await waitFor(() => expect(screen.getByText(/Showing 2 of 2 mappable/i)).toBeInTheDocument());

    // The generated filter panel, driven the way a planner drives it. The
    // control is the one `CRASH_FILTER_FACETS` produced — nothing in this test
    // names a facet the component invented locally, because the component no
    // longer has any local facets to invent.
    fireEvent.click(screen.getByRole("button", { name: /^Pedestrian/ }));

    await waitFor(() => expect(screen.getByText(/Showing 1 of 2 mappable/i)).toBeInTheDocument());
  });

  it("matches nothing, and turns the downloads off, once every severity is switched off", async () => {
    // Answers the way the route does: an empty `severity=` matches no crash.
    const asked: (string | null)[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const severity = new URL(String(input), "http://localhost").searchParams.get("severity");
      asked.push(severity);
      return mockCrashResponse([], severity === "" ? 0 : 521);
    }));

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest({ severityCompleteness: "kabco_full" })} studyArea={seededStudyArea()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Download CSV" })).toBeEnabled());

    const severity = screen.getByRole("group", { name: /Severity/i });
    for (const chip of within(severity).getAllByRole("button", { pressed: true })) fireEvent.click(chip);

    expect(within(severity).queryAllByRole("button", { pressed: true })).toHaveLength(0);
    expect(await screen.findByText("Nothing matches these filters in this area, so there is nothing to export.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeDisabled();
    expect(asked.at(-1)).toBe("");
  });

  it("turns the downloads off when no crash of a live read matches the filters", async () => {
    const response = await realReadOnlyResponse([liveRecord({ externalId: "a", severity: "fatal" })]);
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response) as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    fireEvent.click(await screen.findByRole("button", { name: /Retrieve crash data/i }));
    await screen.findByText(/Showing 1 of 1 mappable/i);
    fireEvent.click(screen.getByRole("button", { name: /^Fatal/ }));

    expect(await screen.findByText(/Showing 0 of 1 mappable/i)).toBeInTheDocument();
    expect(screen.getByText("Nothing matches these filters in this area, so there is nothing to export.")).toBeInTheDocument();
  });

  it("disables a facet the covering source has no field for, and says why", async () => {
    // NOT A DESCRIBED FIXTURE. The coverage declaration here comes from the REAL
    // adapter the real registry resolves for an area only a read-only source
    // covers — a fatality census, which records no lighting at all. Left
    // enabled, the control would return nothing, and nothing on a safety screen
    // reads as "no crash in this corridor happened after dark". That is a claim
    // about a road built on a missing column.
    const response = await realReadOnlyResponse([
      liveRecord({ externalId: "a", severity: "fatal" }),
      liveRecord({ externalId: "b", severity: "fatal" }),
    ]);
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response) as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    await waitFor(() => expect(screen.getByText(/Showing 2 of 2 mappable/i)).toBeInTheDocument());

    const lighting = screen.getByRole("group", { name: /Lighting/i });
    expect(lighting).toHaveTextContent(/does not record lighting/i);
    expect(lighting).toHaveTextContent(/not a finding/i);
    expect(screen.getByRole("button", { name: /^Dark, no street lights/ })).toBeDisabled();

    // A facet the source CAN answer stays live on the same screen, so the
    // disabled state above is a statement about that dimension and not an
    // outage of the whole panel.
    fireEvent.click(screen.getByRole("button", { name: /^Fatal/ }));
    await waitFor(() => expect(screen.getByText(/Showing 0 of 2 mappable/i)).toBeInTheDocument());
  });

  it("drops a live read when the study area changes, so one place's fatalities never plot on another", async () => {
    const response = await realReadOnlyResponse([liveRecord()]);
    vi.stubGlobal("fetch", routedFetch(mockCrashResponse(), response) as unknown as typeof fetch);

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => expect(screen.getByText(/Live read \(not saved\)/i)).toBeInTheDocument());

    // The mocked picker emits a different polygon for a different pick.
    selectStudyArea("far-county");

    await waitFor(() => expect(screen.queryByText(/Live read \(not saved\)/i)).not.toBeInTheDocument());
  });

  it("drops a saved acquisition banner when the study area changes", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    expect(screen.getByLabelText("Crash data coverage")).toHaveTextContent(/California Crash Reporting System/i);

    selectStudyArea("far-county");

    await waitFor(() =>
      expect(screen.getByLabelText("Crash data coverage")).not.toHaveTextContent(/California Crash Reporting System/i)
    );
    expect(screen.getByLabelText("Crash data coverage")).toHaveTextContent(/No crash data has been retrieved for this study area yet/i);
  });

  it("names the sources it checked when a real coverage gap comes back from the lane", async () => {
    // The gap disclosure, end to end and NOT from a described fixture: the
    // response is what `ingestCrashesForStudyArea` really emits for a study area
    // no registered adapter covers, so the `checkedSources` → banner mapping is
    // exercised rather than assumed.
    const { findUncoveredStudyArea } = await import("./helpers/crash-coverage-probe");
    const { CRASH_SOURCE_ADAPTERS } = await import("@/lib/safety/sources/registry");
    const bbox = findUncoveredStudyArea();
    expect(bbox).not.toBeNull();

    const service = {
      from: () => ({
        insert: () => ({ select: () => ({ single: async () => ({ data: { id: "i" }, error: null }) }) }),
        update: () => ({ eq: async () => ({ error: null }) }),
        upsert: async () => ({ error: null }),
      }),
    };
    const result = await ingestCrashesForStudyArea({
      service: service as never,
      workspaceId: "ws-1",
      bbox: bbox!,
      years: [2024],
    });
    expect(result.status).toBe("no_coverage");

    vi.stubGlobal(
      "fetch",
      routedFetch(mockCrashResponse(), { ok: true, json: async () => result } as Response) as unknown as typeof fetch
    );

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("tx-county");
    await waitFor(() => expect(screen.getByRole("button", { name: /Retrieve crash data/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Retrieve crash data/i }));

    await waitFor(() =>
      expect(screen.getByText(/Sources checked for this study area:/i)).toBeInTheDocument()
    );
    const checked = screen.getByText(/Sources checked for this study area:/i);
    for (const adapter of CRASH_SOURCE_ADAPTERS) {
      expect(checked).toHaveTextContent(adapter.label);
    }
  });

  it("reports how many of the matching crashes are actually in view", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => mockCrashResponse([], 4213)) as unknown as typeof fetch
    );

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    selectStudyArea();

    await waitFor(() => {
      expect(screen.getByText(/Showing 0 of 4,213 crashes/)).toBeInTheDocument();
    });
  });
});

/**
 * A row the query matched and the response could not render is a THIRD thing,
 * distinct from "beyond the display cap" and from "not in the record".
 *
 * Without its own sentence, `returnedCount` silently falls below `matchedCount`
 * and the page reports truncation — sending a planner to widen the view looking
 * for records that are already in the table and undrawable.
 */
describe("crashes the response could not draw", () => {
  it("names them separately from the display cap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => mockCrashResponse([], 10, 3)) as unknown as typeof fetch
    );

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    selectStudyArea();

    await waitFor(() =>
      expect(screen.getByText(/3 matching crashes could not be drawn/)).toBeInTheDocument()
    );
    expect(screen.getByText(/missing from the map rather than absent from the record/)).toBeInTheDocument();
  });

  it("says nothing when every matching crash was drawn", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => mockCrashResponse([], 10, 0)) as unknown as typeof fetch
    );

    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} />);
    selectStudyArea();

    await waitFor(() => expect(screen.getByText(/Showing 0 of 10 crashes/)).toBeInTheDocument());
    expect(screen.queryByText(/could not be drawn/)).toBeNull();
  });
});

describe("which area the Safety counts describe (KI-2026-11-02-021)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => mockCrashResponse()) as unknown as typeof fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("says an acquisition with no boundary was counted by its bounding rectangle", async () => {
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={ingest()} studyArea={seededStudyArea()} />);
    expect(await screen.findByTestId("safety-crash-area-basis")).toHaveTextContent(
      "Crashes are counted inside the study area's bounding rectangle, not the place boundary, so these counts can include crashes outside the place."
    );
  });

  it("names the place boundary and the crashes it left out", async () => {
    render(
      <SafetyWorkspace canWriteReports
        workspaceId="ws-1"
        latestIngest={ingest({
          studyArea: { basis: "place_boundary", boundarySource: "picked_place", outsideBoundaryCount: 9, boundaryUnreadable: false, rectangleReportedCount: 11, rectangleMappableCount: 11, countsAreLowerBound: false },
        })}
        studyArea={seededStudyArea()}
      />
    );
    const line = await screen.findByTestId("safety-crash-area-basis");
    expect(line).toHaveTextContent(
      "Crashes are counted inside the place boundary. 9 crashes inside its bounding rectangle but outside the boundary are left out."
    );
    expect(line).not.toHaveTextContent("not the place boundary");
  });

  it("reads the basis a fresh retrieval recorded", async () => {
    const fetchMock = routedFetch(
      mockCrashResponse(),
      mockIngestResponse({
        dimensionCoverage: {
          study_area: { basis: "place_boundary", boundarySource: "drawn_area", outsideBoundaryCount: 1, boundaryUnreadable: false, rectangleReportedCount: 11, rectangleMappableCount: 11, countsAreLowerBound: false },
        },
      })
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() =>
      expect(screen.getByTestId("safety-crash-area-basis")).toHaveTextContent(
        "Crashes are counted inside the drawn study area boundary. 1 crash inside its bounding rectangle but outside the boundary is left out."
      )
    );
  });

  it("sends a drawn area's polygon with the retrieval, and no polygon for a picked place", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const view = render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} studyArea={seededStudyArea()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/ingest"))).toBe(true));
    const drawnPost = fetchMock.mock.calls.find((call) => String(call[0]).includes("/ingest"))!;
    expect(JSON.parse(String((drawnPost[1] as RequestInit).body)).boundary).toEqual(JSON.parse(seededStudyArea().corridorText));
    view.unmount();

    fetchMock.mockClear();
    render(<SafetyWorkspace canWriteReports workspaceId="ws-1" latestIngest={null} />);
    selectStudyArea("ca-county");
    fireEvent.click(await screen.findByRole("button", { name: /Retrieve crash data/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/ingest"))).toBe(true));
    const placePost = fetchMock.mock.calls.find((call) => String(call[0]).includes("/ingest"))!;
    const body = JSON.parse(String((placePost[1] as RequestInit).body));
    expect(body.place).toEqual({ kind: "county", geoid: "06057" });
    expect(body).not.toHaveProperty("boundary");
  });
});
