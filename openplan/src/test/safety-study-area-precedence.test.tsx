import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { SafetyWorkspace } from "@/components/safety/safety-workspace";
import { HIGH_INJURY_NETWORK_PARAMETERS } from "@/lib/safety/high-injury-network";

/**
 * WHICH AREA SAFETY OPENS ON, AND WHETHER IT SAYS SO.
 *
 * THE DEFECT. `/safety` read the workspace's home geography and nothing else.
 * For an MPO or RTPA whose workspace home is a county but whose projects are
 * corridors and cities, that prefilled the county every single time — and the
 * page could not even be told which project it had been opened for. A planner
 * working a two-mile corridor retrieved, mapped and reported crashes for the
 * whole county without anything on screen saying so.
 *
 * These tests are about the RESULT: which boundary the crash query actually ran
 * against, and what the page told the planner about where that boundary came
 * from. They deliberately drive the real `SafetyWorkspace` through the real
 * server loader rather than asserting on props, because "the page passed the
 * right object" is not the same claim as "the right crashes were fetched".
 */

const createClientMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
  // Safety mounts its own `?layer=` handler (`SafetyLayerDeepLink`) now that
  // the route owns its map and the shell's deep link no longer reaches it. No
  // parameter is set in these cases, so an empty bag is the right stand-in —
  // the handler's own behaviour is covered in `safety-owns-the-only-map.test.tsx`.
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadWorkspaceContext: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

// Mapbox-backed; this suite is about which boundary was chosen, not how it draws.
vi.mock("@/components/safety/safety-crash-map", () => ({
  // The real module also exports the z-order anchor the workspace hands to
  // `useWorkspaceGisMapBinding`. A factory mock replaces the WHOLE module, so
  // omitting it makes the import `undefined` and the render throws — which is
  // how a stub silently becomes the thing under test.
  safetyWorkspaceGisAnchorLayerId: () => undefined,
  SafetyCrashMap: () => <div data-testid="safety-crash-map" />,
}));

// The shared any-US-place picker, reduced to the two things this suite needs to
// see: the name the caller vouches for (`externalLabel`), and the fact that the
// boundary in the box is the one the loader seeded.
vi.mock("@/components/models/study-area-picker", () => ({
  StudyAreaPicker: ({ corridorText, externalLabel }: { corridorText: string; externalLabel?: string | null }) => (
    <div>
      <span data-testid="picker-external-label">{externalLabel ?? "(none)"}</span>
      <span data-testid="picker-corridor-text">{corridorText}</span>
    </div>
  ),
}));

import SafetyPage from "@/app/(app)/safety/page";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";

/** A corridor inside the county below — the area a project would actually study. */
const PROJECT_POLYGON = {
  type: "Polygon",
  coordinates: [
    [
      [-121.06, 39.21],
      [-121.02, 39.21],
      [-121.02, 39.25],
      [-121.06, 39.25],
      [-121.06, 39.21],
    ],
  ],
};

/** The whole county — what the workspace states as its home geography. */
const COUNTY_POLYGON = {
  type: "Polygon",
  coordinates: [
    [
      [-121.3, 39.1],
      [-120.0, 39.1],
      [-120.0, 39.6],
      [-121.3, 39.6],
      [-121.3, 39.1],
    ],
  ],
};

function workspaceHomeRow() {
  return {
    home_geography_source: "tigerweb",
    home_geography_kind: "county",
    home_geography_ref: "06057",
    home_geography_label: "Nevada County, California",
    home_country_code: "US",
    home_subdivision_code: "CA",
    home_min_lon: -121.3,
    home_min_lat: 39.1,
    home_max_lon: -120.0,
    home_max_lat: 39.6,
    home_geometry_geojson: COUNTY_POLYGON,
    home_geography_set_at: "2026-07-01T00:00:00.000Z",
  };
}

function projectPlaceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    name: "SR-49 corridor improvements",
    place_source: "tigerweb",
    place_kind: "city",
    place_ref: "0630000",
    place_label: "Grass Valley, California",
    place_country_code: "US",
    place_subdivision_code: "CA",
    place_min_lon: -121.06,
    place_min_lat: 39.21,
    place_max_lon: -121.02,
    place_max_lat: 39.25,
    place_geometry_geojson: PROJECT_POLYGON,
    place_set_at: "2026-07-02T00:00:00.000Z",
    ...overrides,
  };
}

type Result = { data: unknown; error: { message: string } | null };
type IngestFilter = { op: "eq" | "gte" | "lte"; column: string; value: unknown };
type IngestBuilder = {
  eq(column: string, value: unknown): IngestBuilder;
  is(column: string, value: unknown): IngestBuilder;
  gte(column: string, value: unknown): IngestBuilder;
  lte(column: string, value: unknown): IngestBuilder;
  order(): IngestBuilder;
  limit(limit: number): IngestBuilder;
  then(resolve: (value: Result) => unknown): Promise<unknown>;
};
const ingestQueries: Array<{ projection: string; filters: IngestFilter[]; limit: number | null }> = [];
const reportProjections: string[] = [];
const reportFilters: Array<[string, unknown]> = [];

/**
 * A supabase-js query builder that answers with `result` however it is chained.
 * Thenable so an un-terminated builder can be awaited, as the page does for the
 * list reads.
 */
function respondWith(result: Result) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = chain;
  builder.eq = chain;
  builder.order = chain;
  builder.limit = chain;
  builder.maybeSingle = () => Promise.resolve(result);
  builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

function mountSupabase({
  workspace = { data: workspaceHomeRow(), error: null } as Result,
  projectPlace = { data: null, error: null } as Result,
  projectOptions = [] as Array<{ id: string; name: string; status: string }>,
  ingests = [] as Array<Record<string, unknown>>,
  /**
   * Lets a test make the crash-import read FAIL. Without this the fixture is
   * returned whatever happens, so the failure path — the one where the page
   * could tell an agency it has no crash data — is unreachable by any test.
   */
  ingestsResult = null as Result | null,
  currentIngestError = null as string | null,
  historyIngestError = null as string | null,
  /** Fails only the read of this area's newest successful retrieval. */
  lastGoodIngestError = null as string | null,
  reports = [] as Array<Record<string, unknown>>,
}: {
  workspace?: Result;
  projectPlace?: Result;
  projectOptions?: Array<{ id: string; name: string; status: string }>;
  ingests?: Array<Record<string, unknown>>;
  ingestsResult?: Result | null;
  currentIngestError?: string | null;
  historyIngestError?: string | null;
  lastGoodIngestError?: string | null;
  reports?: Array<Record<string, unknown>>;
} = {}) {
  createClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      if (table === "workspaces") return respondWith(workspace);
      if (table === "projects") {
        return {
          // The two reads on `projects` are told apart by their projection: the
          // place read is the only one that asks for the boundary geometry.
          select: (columns: string) =>
            columns.includes("place_geometry_geojson")
              ? respondWith(projectPlace)
              : respondWith({ data: projectOptions, error: null }),
        };
      }
      if (table === "safety_crash_ingests") return {
        select: (projection: string) => {
          const query = { projection, filters: [] as IngestFilter[], limit: null as number | null };
          ingestQueries.push(query);
          const filter = (op: IngestFilter["op"], column: string, value: unknown): IngestBuilder => {
            query.filters.push({ op, column, value });
            return builder;
          };
          const result = () => {
            if (lastGoodIngestError && query.filters.some(({ column }) => column === "status")) {
              return { data: null, error: { message: lastGoodIngestError } };
            }
            if (currentIngestError && query.limit === 1) return { data: ingests, error: { message: currentIngestError } };
            if (historyIngestError && query.limit === 8) return { data: null, error: { message: historyIngestError } };
            if (ingestsResult) return ingestsResult;
            const rows = ingests.map((row) => ({ workspace_id: WORKSPACE_ID, ...row }) as Record<string, unknown>)
              .filter((row) => query.filters.every(({ op, column, value }) => {
                if (op === "eq") return row[column] === value;
                const actual = row[column];
                return typeof actual === "number" && typeof value === "number"
                  && (op === "gte" ? actual >= value : actual <= value);
              }))
              .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
              .slice(0, query.limit ?? ingests.length)
              .map((row) => Object.fromEntries(projection.split(",").map((column) => [column.trim(), row[column.trim()]])));
            return { data: rows, error: null };
          };
          const builder: IngestBuilder = {
            eq: (column: string, value: unknown) => filter("eq", column, value),
            is: (column: string, value: unknown) => filter("eq", column, value),
            gte: (column: string, value: unknown) => filter("gte", column, value),
            lte: (column: string, value: unknown) => filter("lte", column, value),
            order: () => builder,
            limit: (limit: number) => { query.limit = limit; return builder; },
            then: (resolve: (value: Result) => unknown) => Promise.resolve(result()).then(resolve),
          };
          return builder;
        },
      };
      if (table === "reports") return { select: (projection: string) => {
        reportProjections.push(projection);
        const builder = respondWith({ data: reports.map((row) => Object.fromEntries(projection.split(",").map((column) =>
          column.trim() === "safety_plan:metadata_json->safetyActionPlan"
            ? ["safety_plan", (row.metadata_json as Record<string, unknown> | undefined)?.safetyActionPlan]
            : [column.trim(), row[column.trim()]]
        ))), error: null });
        builder.eq = (column: string, value: unknown) => { reportFilters.push([column, value]); return builder; };
        return builder;
      } };
      throw new Error(`Unexpected table: ${table}`);
    },
  });
}

async function renderSafety(searchParams?: { projectId?: string }) {
  const page = await SafetyPage({ searchParams: Promise.resolve(searchParams ?? {}) });
  await act(async () => {
    render(page);
  });
}

/** The bbox the crash query was actually issued for, or null if none was. */
function crashQueryBbox(fetchMock: ReturnType<typeof vi.fn>) {
  const call = fetchMock.mock.calls.find((args) => String(args[0]).includes("/api/safety/crashes?"));
  if (!call) return null;
  const params = new URL(String(call[0]), "http://localhost").searchParams;
  return {
    minLon: Number(params.get("minLon")),
    maxLon: Number(params.get("maxLon")),
  };
}

const findWorkspace = (node: ReactNode): ReactElement<ComponentProps<typeof SafetyWorkspace>> | undefined => {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === SafetyWorkspace) return child as ReactElement<ComponentProps<typeof SafetyWorkspace>>;
    const found = findWorkspace(child.props.children);
    if (found) return found;
  }
  return undefined;
};

describe("Safety report saving follows the member's role", () => {
  it.each([["member", true], ["viewer", false]] as const)("passes a %s the right to save reports: %s", async (role, offered) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role } });
    mountSupabase();
    const page = await SafetyPage({ searchParams: Promise.resolve({}) });
    expect(findWorkspace(page)?.props.canWriteReports).toBe(offered);
  });
});

describe("Safety opens on the right study area", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ingestQueries.length = 0;
    reportProjections.length = 0;
    reportFilters.length = 0;
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "admin" },
    });
    fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ type: "FeatureCollection", features: [], returnedCount: 0, matchedCount: 0 }),
    }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads exact comparison eligibility without promoting other report types or plan reports", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null },
      projectOptions: [{ id: PROJECT_ID, name: "SR-49 corridor improvements", status: "active" }],
      ingests: [retainedAcquisition({ severity_completeness: "kabco_full" })], reports: [
      { id: "analysis", title: "Analysis", report_type: "analysis_summary", land_use_plan_id: null, metadata_json: { safetyActionPlan: { ingestId: "other", attachments: [] }, privateNotes: "unused" } },
      { id: "standard", title: "Project status", report_type: "project_status", land_use_plan_id: null },
      { id: "plan", title: "Plan report", report_type: "project_status", land_use_plan_id: "plan-id" },
      { id: "unknown", title: "Unknown type" },
    ] });
    const page = await SafetyPage({ searchParams: Promise.resolve({ projectId: PROJECT_ID }) });
    // Loader contract only. The panel suite exercises the resulting link; this
    // assertion does not claim a browser or database query executed.
    expect(reportProjections).toEqual(["id, title, report_type, land_use_plan_id, safety_plan:metadata_json->safetyActionPlan"]);
    expect(reportFilters).toEqual([["workspace_id", WORKSPACE_ID], ["project_id", PROJECT_ID]]);
    expect(findWorkspace(page)?.props.projectReports?.map((row) => row.safetyActionPlan)).toEqual([
      { ingestId: "other", attachments: [] }, null, null, null,
    ]);
    expect(findWorkspace(page)?.props.projectReports?.map(({ id, supportsSafetyComparison }) => ({ id, supportsSafetyComparison }))).toEqual([
      { id: "analysis", supportsSafetyComparison: false }, { id: "standard", supportsSafetyComparison: true },
      { id: "plan", supportsSafetyComparison: false }, { id: "unknown", supportsSafetyComparison: false },
    ]);
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({
      type: "FeatureCollection", features: [], returnedCount: 0, matchedCount: 0,
      highInjuryNetwork: {
        status: "computed", basis: "ksi", method: "road_segments", years: [2025], segments: [],
        crashesConsidered: 0, crashesPlaced: 0, segmentsWithCrashes: 0, roadMilesReviewed: 0,
        listedMiles: 0, listedCrashes: 0, roadSources: [], parameters: HIGH_INJURY_NETWORK_PARAMETERS,
      },
    }) });
    await act(async () => { render(page); });
    expect(await screen.findByRole("link", { name: "Review No Build, alternatives and applicability in this report" })).toHaveAttribute("href", "/reports/standard?safetyComparison=1&safetyIngestId=retained-corridor-acquisition");
  });

  it("retrieves crashes for the project's corridor, not the workspace's county", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null } });

    await renderSafety({ projectId: PROJECT_ID });

    // The result that matters: the crash query ran against the corridor. Before
    // this, the same page issued the county bbox and nothing said otherwise.
    await waitFor(() => expect(crashQueryBbox(fetchMock)).not.toBeNull());
    expect(crashQueryBbox(fetchMock)).toEqual({ minLon: -121.06, maxLon: -121.02 });
  });

  it("names the project the area came from, so a corridor is not mistaken for the county", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null } });

    await renderSafety({ projectId: PROJECT_ID });

    expect(await screen.findByText(/Starting from the study area set on/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "SR-49 corridor improvements" })).toHaveAttribute(
      "href",
      `/projects/${PROJECT_ID}`
    );
    expect(screen.getByText(/\(Grass Valley, California\)/)).toBeInTheDocument();
    // And the picker card carries the same name rather than "Custom study area".
    expect(screen.getByTestId("picker-external-label")).toHaveTextContent("Grass Valley, California");
  });

  it("falls back to the workspace home only when the project has none, and says which it used", async () => {
    mountSupabase({
      projectPlace: { data: projectPlaceRow({ place_geometry_geojson: null }), error: null },
    });

    await renderSafety({ projectId: PROJECT_ID });

    expect(await screen.findByText(/Starting from this workspace[\u2019']s home geography/i)).toBeInTheDocument();
    expect(screen.getByText(/\(Nevada County, California\)/)).toBeInTheDocument();
    // The fall-through is explained, not left for the planner to notice: a
    // county-wide retrieval must not pass for a corridor-scoped one.
    expect(
      screen.getByText(/SR-49 corridor improvements has no study area of its own yet/i)
    ).toBeInTheDocument();
  });

  it("discloses a project it could not read instead of quietly retrieving the county", async () => {
    mountSupabase({
      projectPlace: { data: null, error: { message: "permission denied for table projects" } },
    });

    await renderSafety({ projectId: PROJECT_ID });

    expect(
      await screen.findByText(/could not read the project this page was opened for/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/permission denied for table projects/).closest("details")).not.toBeNull();
    expect(
      screen.getByText(/whose record could not be read, so its study area could not be used/i)
    ).toBeInTheDocument();
  });

  it("calls a deployment without the place columns unmigrated, not a failed read", async () => {
    // Classify first, collect what is left. A deployment that has not applied
    // 20260728000009 answers 42703 for every place column; saying "this page
    // could not read the project" there would send an operator hunting a
    // permissions problem that does not exist.
    mountSupabase({
      projectPlace: { data: null, error: { message: 'column projects.place_source does not exist' } },
    });

    await renderSafety({ projectId: PROJECT_ID });

    expect(
      await screen.findByText(/Nothing could be inherited from the project this page was opened for/i)
    ).toBeInTheDocument();
    // The migration is named only behind the operator disclosure.
    expect(screen.getByText(/Apply migration 20260728000009/).closest("details")).not.toBeNull();
    expect(screen.queryByText(/Part of this page could not be read/i)).not.toBeInTheDocument();
  });

  it("refuses to inherit from a project that is not in this workspace", async () => {
    // `maybeSingle` answers "no row" for another workspace's project, which is an
    // answer and not a failure — and must not read as "that project has no area".
    mountSupabase({ projectPlace: { data: null, error: null } });

    await renderSafety({ projectId: PROJECT_ID });

    expect(
      await screen.findByText(/not in this workspace, so its study area could not be used/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Starting from this workspace[\u2019']s home geography/i)).toBeInTheDocument();
  });

  it("still opens on the workspace home when no project is named", async () => {
    mountSupabase();

    await renderSafety();

    await waitFor(() => expect(crashQueryBbox(fetchMock)).not.toBeNull());
    expect(crashQueryBbox(fetchMock)).toEqual({ minLon: -121.3, maxLon: -120.0 });
    expect(screen.getByText(/Starting from this workspace[\u2019']s home geography/i)).toBeInTheDocument();
    // Nothing was asked for, so nothing is claimed about a project.
    expect(screen.queryByText(/study area could not be used/i)).not.toBeInTheDocument();
  });

  it("attaches the next acquisition to the project it was opened for, over the last one's habit", async () => {
    // Without this, a planner who opened Safety for a project and retrieved
    // crashes left the project's safety lane empty — the acquisition landed on
    // whichever project the PREVIOUS one had used. An id named in the URL is a
    // statement; the last acquisition's project is only a habit.
    const OTHER_PROJECT_ID = "33333333-3333-4333-8333-333333333333";
    mountSupabase({
      projectPlace: { data: projectPlaceRow(), error: null },
      projectOptions: [
        { id: PROJECT_ID, name: "SR-49 corridor improvements", status: "active" },
        { id: OTHER_PROJECT_ID, name: "Downtown streetscape", status: "active" },
      ],
      ingests: [
        {
          id: "ingest-1",
          project_id: OTHER_PROJECT_ID,
          source_label: "California Crash Reporting System (CCRS)",
          coverage_state: "ccrs_ca_statewide",
          severity_completeness: "fatal_injury_only",
          status: "ready",
          crash_count: 12,
          geocoded_count: 12,
          truncated: false,
          years_requested: [2025],
          fetch_error: null,
          created_at: "2026-07-20T00:00:00.000Z",
        },
      ],
    });

    await renderSafety({ projectId: PROJECT_ID });

    const selector = await screen.findByLabelText(/Project for this crash import/i);
    expect(selector).toHaveValue(PROJECT_ID);
  });

  it("preselects nothing, and fetches nothing, when neither the project nor the workspace has an area", async () => {
    mountSupabase({ workspace: { data: null, error: null } });

    await renderSafety();

    expect(await screen.findByText(/Choose a study area above/i)).toBeInTheDocument();
    expect(crashQueryBbox(fetchMock)).toBeNull();
    expect(screen.getByTestId("picker-external-label")).toHaveTextContent("(none)");
  });

  /**
   * A failed crash-import read may not read as "no crash data".
   *
   * The page destructured `{ data: ingestRows }` out of a `Promise.all`, so a
   * revoked grant or a dropped column arrived as an empty array and the page
   * said "No crash data has been retrieved for this study area yet." On a safety
   * module that sentence is close to a statement about an agency's collision
   * record, and a planner acting on it would go and re-import data they already
   * have.
   */
  it("says the crash-import history could not be read, rather than that none exists", async () => {
    mountSupabase({
      historyIngestError: "permission denied for table safety_crash_ingests",
    });
    await renderSafety();

    expect(screen.queryByText(/No crash data has been retrieved for this study area yet/i)).toBeNull();
    expect(screen.getByText(/crash-import history could not be read/i)).toBeInTheDocument();
    expect(screen.getByText(/failed lookup, not a finding/i)).toBeInTheDocument();
  });

  it("still says the ordinary empty state when the read succeeded and there is nothing", async () => {
    mountSupabase();
    await renderSafety();

    expect(screen.getByText(/No crash data has been retrieved for this study area yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not be read/i)).toBeNull();
  });

  function retainedAcquisition(overrides: Record<string, unknown> = {}) {
    return {
      id: "retained-corridor-acquisition",
      project_id: PROJECT_ID,
      source_label: "Retained corridor source",
      coverage_state: "fars_fatal_only",
      severity_completeness: "fatal_only",
      status: "ready",
      crash_count: 12,
      geocoded_count: 12,
      truncated: false,
      years_requested: [2025],
      created_at: "2026-07-01T00:00:00.000Z",
      min_lon: -121.06, min_lat: 39.21, max_lon: -121.02, max_lat: 39.25,
      ...overrides,
    };
  }

  it.each(["project", "extent"])("restores coverage beyond eight newer acquisitions for another %s", async (scope) => {
    const newer = Array.from({ length: 12 }, (_, index) => retainedAcquisition({
      id: `unrelated-${index}`,
      created_at: `2026-08-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      ...(scope === "project"
        ? { project_id: "33333333-3333-4333-8333-333333333333" }
        : { min_lon: -120, max_lon: -119 }),
    }));
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition(), ...newer] });

    await renderSafety({ projectId: PROJECT_ID });

    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText("Retained corridor source")).toBeInTheDocument();
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((args) => String(args[0]).includes("/api/safety/crashes?"));
      expect(new URL(String(call?.[0]), "http://localhost").searchParams.get("ingestId")).toBe("retained-corridor-acquisition");
    });
    const currentQuery = ingestQueries.find((query) => query.limit === 1);
    expect(currentQuery?.projection.split(",")).toEqual(expect.arrayContaining(["id", "project_id", "source_label", "min_lon", "min_lat", "max_lon", "max_lat"]));
    expect(currentQuery?.filters).toEqual(expect.arrayContaining([
      { op: "eq", column: "workspace_id", value: WORKSPACE_ID },
      { op: "eq", column: "project_id", value: PROJECT_ID },
    ]));
    for (const column of ["min_lon", "min_lat", "max_lon", "max_lat"]) {
      expect(currentQuery?.filters).toContainEqual(expect.objectContaining({ op: "gte", column }));
      expect(currentQuery?.filters).toContainEqual(expect.objectContaining({ op: "lte", column }));
    }
  });

  it("reads the acquisition's source so the banner words serious injury the way the corridor does (KI-2026-11-02-046)", async () => {
    // CCRS recorded as fatal_injury_only means its injured-person join did not
    // run. Without `source_id` in the projection the banner cannot tell that
    // from a source that never separates serious injury.
    mountSupabase({
      projectPlace: { data: projectPlaceRow(), error: null },
      ingests: [retainedAcquisition({ source_id: "ccrs-ca", coverage_state: "ccrs_ca_statewide", severity_completeness: "fatal_injury_only" })],
    });
    await renderSafety({ projectId: PROJECT_ID });
    const currentQuery = ingestQueries.find((query) => query.limit === 1);
    expect(currentQuery?.projection.split(",")).toEqual(expect.arrayContaining(["source_id", "severity_completeness"]));
    expect(within(screen.getByLabelText("Crash data coverage")).getByTestId("safety-serious-injury-caveat")).toHaveTextContent(
      "injured-person records, which do, were not joined for these crashes"
    );
  });

  it("keeps round-trip coordinate tolerance when restoring a retained source", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition({ min_lon: -121.06 + 0.0000005 })] });
    await renderSafety({ projectId: PROJECT_ID });
    expect(within(screen.getByLabelText("Crash data coverage")).getByText("Retained corridor source")).toBeInTheDocument();
  });

  it("reads which area the retained counts describe from the acquisition's coverage (KI-2026-11-02-021)", async () => {
    mountSupabase({
      projectPlace: { data: projectPlaceRow(), error: null },
      ingests: [retainedAcquisition({
        dimension_coverage: { study_area: { basis: "place_boundary", boundarySource: "project_place", outsideBoundaryCount: 9, boundaryUnreadable: false, rectangleReportedCount: 11, rectangleMappableCount: 11, countsAreLowerBound: false } },
      })],
    });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText(
      "Crashes are counted inside the place boundary. 9 crashes inside its bounding rectangle but outside the boundary are left out."
    )).toBeInTheDocument();
  });

  it("discloses a failed current-acquisition lookup even when recent history loads", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition()], currentIngestError: "acquisition lookup unavailable" });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText(/current crash acquisition could not be read/i)).toBeInTheDocument();
    expect(within(coverage).getByText(/failed lookup, not a finding/i)).toBeInTheDocument();
    expect(within(coverage).queryByText(/crash-import history could not be read/i)).toBeNull();
    expect(within(coverage).queryByText("Retained corridor source")).toBeNull();
    expect(screen.getByText("Retained corridor source")).toBeInTheDocument();
    expect(within(coverage).queryByText(/No crash data has been retrieved/i)).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/safety/crashes?"))).toBe(false);
  });

  const failedRetry = (overrides: Record<string, unknown> = {}) => retainedAcquisition({
    id: "failed-retry",
    status: "failed",
    coverage_state: "source_unavailable",
    crash_count: 0,
    geocoded_count: 0,
    fetch_error: "source timed out",
    created_at: "2026-08-01T00:00:00.000Z",
    ...overrides,
  });

  it("keeps this area's earlier crashes on screen when the newest attempt failed", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition(), failedRetry()] });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText("Retained corridor source")).toBeInTheDocument();
    expect(within(coverage).getByText(/12 reported/)).toBeInTheDocument();
    expect(coverage).toHaveTextContent("source timed out");
    expect(coverage).toHaveTextContent(
      "Still showing the crashes retrieved July 1, 2026 at 00:00 (UTC, no workspace time zone set)."
    );
    expect(coverage).not.toHaveTextContent(/\b0 reported/);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=retained-corridor-acquisition"))).toBe(true));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=failed-retry"))).toBe(false);
  });

  it("never fills a failed attempt with another area's or project's crashes", async () => {
    mountSupabase({
      projectPlace: { data: projectPlaceRow(), error: null },
      ingests: [
        retainedAcquisition({ id: "neighbouring-area", min_lon: -120, max_lon: -119 }),
        retainedAcquisition({ id: "other-project", project_id: "33333333-3333-4333-8333-333333333333" }),
        failedRetry(),
      ],
    });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(coverage).toHaveTextContent("Crash data could not be retrieved.");
    expect(coverage).toHaveTextContent("source timed out");
    expect(within(coverage).queryByText("Retained corridor source")).toBeNull();
    expect(coverage).not.toHaveTextContent(/reported ·/);
    expect(coverage).not.toHaveTextContent(/Still showing/);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/safety/crashes?"))).toBe(false);
  });

  // The host stops a retrieval at its time limit without marking the row, and
  // a colleague's running retrieval looks the same.
  const unfinishedRetry = (overrides: Record<string, unknown> = {}) =>
    failedRetry({ id: "unfinished-retry", status: "fetching", coverage_state: "fars_fatal_only", fetch_error: null, ...overrides });

  it("keeps this area's earlier crashes on screen when the newest attempt never finished", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition(), unfinishedRetry()] });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText("Retained corridor source")).toBeInTheDocument();
    expect(within(coverage).getByText(/12 reported/)).toBeInTheDocument();
    expect(coverage).toHaveTextContent(
      "A retrieval started August 1, 2026 at 00:00 (UTC, no workspace time zone set) and has not finished."
    );
    expect(coverage).toHaveTextContent(
      "Still showing the crashes retrieved July 1, 2026 at 00:00 (UTC, no workspace time zone set)."
    );
    expect(coverage).not.toHaveTextContent(/\b0 reported/);
    expect(within(coverage).queryByTestId("safety-retrieval-failed")).toBeNull();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=retained-corridor-acquisition"))).toBe(true));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=unfinished-retry"))).toBe(false);
  });

  it("shows no zero counts when the only attempt for this area never finished", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [unfinishedRetry()] });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(coverage).toHaveTextContent(/A retrieval started .* and has not finished\./);
    expect(coverage).not.toHaveTextContent(/reported ·/);
    expect(coverage).not.toHaveTextContent(/Still showing/);
    expect(await within(coverage).findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/safety/crashes?"))).toBe(false);
  });

  it("says after a reload that a year's file was never read", async () => {
    mountSupabase({
      projectPlace: { data: projectPlaceRow(), error: null },
      ingests: [retainedAcquisition({
        years_requested: [2021, 2022, 2023, 2024, 2025],
        published_through_provenance: {
          sourceFiles: [
            { year: 2021, sourceUrl: "https://example.test/2021.zip", status: "failed", failure: "the file was not delivered within 40 s" },
            { year: 2022, sourceUrl: "https://example.test/2022.zip", status: "read", failure: null },
          ],
        },
      })],
    });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText(/12 reported/)).toBeInTheDocument();
    expect(coverage).toHaveTextContent("Years requested: 2021, 2022, 2023, 2024, 2025.");
    const notRead = within(coverage).getByTestId("safety-years-not-read");
    expect(notRead).toHaveTextContent("The file for 2021 could not be read, so 2021 is not in these counts.");
    expect(notRead).toHaveTextContent("Reason: the file was not delivered within 40 s.");
  });

  it("does not withhold a readable acquisition because the earlier-crashes read failed", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition()], lastGoodIngestError: "earlier crashes unavailable" });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText("Retained corridor source")).toBeInTheDocument();
    expect(within(coverage).getByText(/12 reported/)).toBeInTheDocument();
    expect(within(coverage).queryByText(/could not be read/i)).toBeNull();
    expect(screen.queryByText(/last retrieved crashes/i)).toBeNull();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=retained-corridor-acquisition"))).toBe(true));
  });

  it("discloses the failed earlier-crashes read when the newest attempt holds nothing", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition(), failedRetry()], lastGoodIngestError: "earlier crashes unavailable" });
    await renderSafety({ projectId: PROJECT_ID });
    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).getByText(/current crash acquisition could not be read/i)).toBeInTheDocument();
    expect(within(coverage).queryByText("Retained corridor source")).toBeNull();
    expect(coverage).not.toHaveTextContent(/reported ·/);
    expect(screen.getAllByText(/last retrieved crashes/i).length).toBeGreaterThan(0);
  });

  it("keeps verified current coverage readable when only the recent-history list fails", async () => {
    mountSupabase({ projectPlace: { data: projectPlaceRow(), error: null }, ingests: [retainedAcquisition()], historyIngestError: "history unavailable" });
    await renderSafety({ projectId: PROJECT_ID });
    expect(within(screen.getByLabelText("Crash data coverage")).getByText("Retained corridor source")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("ingestId=retained-corridor-acquisition"))).toBe(true));
  });

  it("does not present an older area's acquisition as the current area's coverage", async () => {
    mountSupabase({
      ingests: [{
        id: "ingest-old-area",
        project_id: null,
        source_label: "California Crash Reporting System (CCRS)",
        attribution: "California Highway Patrol",
        coverage_state: "ccrs_ca_statewide",
        severity_completeness: "fatal_injury_only",
        status: "ready",
        crash_count: 99,
        geocoded_count: 99,
        truncated: false,
        years_requested: [2024],
        fetch_error: null,
        created_at: "2026-09-01T00:00:00.000Z",
        min_lon: -83.2,
        min_lat: 39.8,
        max_lon: -82.8,
        max_lat: 40.1,
        county_code: null,
      }],
    });

    await renderSafety();

    const coverage = screen.getByLabelText("Crash data coverage");
    expect(within(coverage).queryAllByText(/California Crash Reporting System/i)).toHaveLength(0);
    expect(within(coverage).getByText(/No crash data has been retrieved for this study area yet/i)).toBeInTheDocument();
  });
});
