import { pagingFake } from "./helpers/paging-fake";
import { render, screen, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A model-run citation may never travel as a bare title. The owner's decision
 * (2026-08-03) is DISCLOSE, NEVER RESTRICT: a planner may cite ANY run — any
 * engine, any status, any claim tier — and the software's side of that deal is
 * that every citation renders with its engine, status, and claim tier, and a
 * failed or sketch-grade run carries a visible non-blocking warning (sketch_abm
 * VMT ran ~56% below the CARB reference in validation).
 *
 * This file drives the REAL public plan page and the REAL evidence-run picker.
 * Non-vacuity proven by mutation on 2026-08-03: removing the "Cited run"
 * disclosure from the public page failed the first test; removing the warning
 * render from the picker failed the picker test; dropping `engine_key` from the
 * page's model_runs select failed the projection test.
 */

const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const routerRefreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  useRouter: () => ({ refresh: routerRefreshMock, push: vi.fn() }),
}));

// ---------------------------------------------------------------------------
// A fake service-role client for the public page. Routes on TABLE NAME and
// records every select string, so the tests can assert the PROJECTION — a
// mocked client returns the fixture whatever columns are asked for, so the
// projection assertion is the only thing that catches a dropped column.
// ---------------------------------------------------------------------------

const selectCalls: Record<string, string[]> = {};
/**
 * The `.eq()` column names of each read, aligned with `selectCalls` by index.
 * Recorded because this page runs on the SERVICE-ROLE client: RLS is not in
 * play and the filters ARE the access control (the document page proved by
 * mutation that render assertions are blind to a deleted filter). The map
 * read's `workspace_id` scope is the thing that keeps a link row whose
 * workspace diverged from its cycle's off a public page.
 */
const filterCalls: Record<string, string[][]> = {};
let tableData: Record<string, unknown>;
/**
 * Tables whose read should FAIL this render. A mocked client hands back the
 * fixture no matter what, so the only way to exercise the failure path — the one
 * a resident actually hits — is to make a named table answer with an error.
 */
let tableErrors: Record<string, { message: string }>;

type FakeResult = { data: unknown; error: { message: string } | null };

function fakeQuery(tableName: string, filters: string[]) {
  const resolveResult = (): FakeResult => {
    const error = tableErrors[tableName];
    // A failed read carries no rows. Returning the fixture AND an error would
    // let a page look correct while ignoring the error entirely.
    if (error) return { data: null, error };
    // An EXPLICIT null in the fixture is a successful read that found nothing —
    // the genuine-absence case, which must stay distinguishable from a failure.
    // A table simply missing from the fixture still answers with an empty list.
    const seeded = tableData[tableName];
    return { data: seeded === undefined ? [] : seeded, error: null };
  };
  const q: {
    eq: (column: string, value: unknown) => typeof q;
    in: () => typeof q;
    order: () => typeof q;
    limit: () => typeof q;
    range: (from: number, toInclusive: number) => Promise<unknown>;
    maybeSingle: () => Promise<FakeResult>;
    then: (resolve: (value: FakeResult) => unknown) => Promise<unknown>;
  } = {
    eq: (column: string) => {
      filters.push(column);
      return q;
    },
    in: () => q,
    order: () => q,
    limit: () => q,
    range: pagingFake(() => resolveResult(), { serverCap: 1000 }).range,
    maybeSingle: async () => resolveResult(),
    then: (resolve) => Promise.resolve(resolveResult()).then(resolve),
  };
  return q;
}

const fromMock = vi.fn((tableName: string) => ({
  select: vi.fn((columns: string) => {
    (selectCalls[tableName] ??= []).push(columns);
    const filters: string[] = [];
    (filterCalls[tableName] ??= []).push(filters);
    return fakeQuery(tableName, filters);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ from: fromMock }),
}));

/**
 * The rows the page hands the shared map builder. Recorded so a test can see
 * what the map was given; the map component itself draws nothing in jsdom.
 */
const mapBuilderCalls = vi.hoisted(() => [] as Array<{ rows: unknown[]; matchedCount: number | null }>);
vi.mock("@/lib/cartographic/rtp-cycle-project-layer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cartographic/rtp-cycle-project-layer")>();
  return {
    ...actual,
    buildRtpCycleProjectFeatureCollection: (
      ...args: Parameters<typeof actual.buildRtpCycleProjectFeatureCollection>
    ) => {
      mapBuilderCalls.push({ rows: args[0], matchedCount: args[1] });
      return actual.buildRtpCycleProjectFeatureCollection(...args);
    },
  };
});

import PublicRtpWhyPage from "@/app/(published)/plan/[shareToken]/page";
import { RtpPriorityScoreEditor } from "@/components/projects/rtp-priority-score-editor";

import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";
import { US_CA_RTP_PRIORITY_FRAMEWORK } from "@/lib/rtp/frameworks/us-ca";

const CA_CRITERIA = resolveRtpPriorityCriteria(US_CA_RTP_PRIORITY_FRAMEWORK);

/** The workspace that published the plan, and a different one. */
const WORKSPACE_ID = "workspace-1";
const OTHER_WORKSPACE_ID = "workspace-2";


function seedPublicPageData() {
  mapBuilderCalls.length = 0;
  for (const key of Object.keys(selectCalls)) delete selectCalls[key];
  for (const key of Object.keys(filterCalls)) delete filterCalls[key];
  tableErrors = {};
  tableData = {
    rtp_cycles: {
      id: "cycle-1",
      workspace_id: WORKSPACE_ID,
      title: "Example Region RTP 2050",
      status: "adopted",
      geography_label: null,
      horizon_start_year: 2026,
      horizon_end_year: 2050,
      summary: null,
    },
    project_rtp_cycle_links: [
      {
        id: "link-failed",
        portfolio_role: "constrained",
        priority_rationale: "Rationale A",
        priority_scores: { vmt_reduction: 3 },
        evidence_model_run_id: "run-failed",
        projects: { id: "p1", workspace_id: WORKSPACE_ID, name: "Corridor improvements", status: "active", summary: null },
      },
      {
        id: "link-sketch",
        portfolio_role: "candidate",
        priority_rationale: "Rationale B",
        priority_scores: { vmt_reduction: 2 },
        evidence_model_run_id: "run-sketch",
        projects: { id: "p2", workspace_id: WORKSPACE_ID, name: "Trail network", status: "active", summary: null },
      },
    ],
    funding_awards: [],
    model_run_kpis: [
      { run_id: "run-sketch", kpi_name: "resident_vmt_per_capita", value: 18.2, geometry_ref: null },
    ],
    model_runs: [
      { id: "run-failed", run_title: "Old corridor run", engine_key: "aequilibrae", status: "failed" },
      { id: "run-sketch", run_title: "Sketch scenario run", engine_key: "sketch_abm", status: "succeeded" },
    ],
    modeling_claim_decisions: [
      { model_run_id: "run-failed", claim_status: "screening_grade" },
    ],
  };
}

async function renderPublicPage() {
  const page = await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: "share-token-abcdef" }) });
  return render(page);
}

describe("public RTP plan page — a citation travels with engine, status, and claim tier", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedPublicPageData();
  });

  it("renders engine · status · claim tier beside every model-run citation", async () => {
    await renderPublicPage();

    // The failed run: engine + status + its recorded tier, next to its title.
    expect(screen.getByText(/Fast Screening · Failed · Screening-grade/)).toBeTruthy();
    expect(screen.getAllByText(/Old corridor run/).length).toBeGreaterThan(0);

    // The sketch run: engine + status + the honest absence of a tier.
    expect(screen.getByText(/Sketch Activity Model · Succeeded · Claim tier not recorded/)).toBeTruthy();
  });

  it("warns — without hiding the citation — when a cited run failed or is sketch-grade", async () => {
    await renderPublicPage();

    // The failed run's warning, with the citation still on the page.
    expect(screen.getByText(/This cited run failed/)).toBeTruthy();
    // The sketch-grade warning names the known low bias.
    expect(screen.getByText(/roughly 56% below the CARB reference/)).toBeTruthy();
    // DISCLOSE, NEVER RESTRICT: both projects and both citations still render.
    expect(screen.getByText("Corridor improvements")).toBeTruthy();
    expect(screen.getByText("Trail network")).toBeTruthy();
  });

  it("asks the database for the columns the disclosure renders", async () => {
    await renderPublicPage();

    // A mocked client returns the fixture whatever columns are asked for, so
    // the projection string is the artifact under test (see CLAUDE.md).
    const runSelects = selectCalls["model_runs"] ?? [];
    expect(runSelects.some((columns) => columns.includes("engine_key") && columns.includes("status"))).toBe(true);
    const claimSelects = selectCalls["modeling_claim_decisions"] ?? [];
    expect(claimSelects.some((columns) => columns.includes("claim_status") && columns.includes("model_run_id"))).toBe(true);
    // geometry_ref is load-bearing: the run-level KPI filter is
    // `!row.geometry_ref` (modeling-evidence.ts), the field is optional in
    // the type, and the clients are untyped — so dropping the column from
    // the .select() makes every row arrive undefined, corridor-slice KPIs
    // pass as run-level evidence on the PUBLIC plan page, and the whole
    // suite stays green. The projection string is the only artifact that
    // can catch it (2026-08-03 review, the review's top finding).
    const kpiSelects = selectCalls["model_run_kpis"] ?? [];
    expect(kpiSelects.length).toBeGreaterThan(0);
    for (const columns of kpiSelects) {
      expect(columns).toContain("geometry_ref");
    }
  });
});

describe("RTP evidence-run picker — every offered and cited run is disclosed, none is refused", () => {
  const availableRuns = [
    {
      id: "run-sketch",
      title: "Sketch scenario run",
      engineKey: "sketch_abm",
      status: "succeeded",
      claimStatus: null,
      claimReadFailed: false,
    },
    {
      id: "run-calibrated",
      title: "Count-calibrated run",
      engineKey: "aequilibrae",
      status: "succeeded",
      claimStatus: "calibrated_to_counts" as const,
      claimReadFailed: false,
    },
  ];

  const failedRunDisclosure = {
    engineKey: "aequilibrae",
    status: "failed",
    claimStatus: "screening_grade" as const,
    claimReadFailed: false,
    runReadFailed: false,
  };

  function renderEditor(overrides?: Partial<Parameters<typeof RtpPriorityScoreEditor>[0]>) {
    const rendered = render(
      <RtpPriorityScoreEditor
        canWrite
        projectId="p1"
        linkId="link-1"
        initialScores={{}}
        availableRuns={availableRuns}
        initialEvidenceRunId={null}
        modelingEvidence={null}
        evidenceRunDisclosure={null}
        safetyEvidence={null}
        criteria={CA_CRITERIA}
        {...overrides}
      />
    );
    // The evidence picker lives inside the collapsible scoring section.
    fireEvent.click(screen.getByRole("button", { name: /Priority scoring/ }));
    return rendered;
  }

  beforeEach(() => vi.clearAllMocks());

  it("labels every offered run with engine · status · claim tier", () => {
    renderEditor();

    expect(
      screen.getByRole("option", { name: /Sketch scenario run: Sketch Activity Model · Succeeded · Claim tier not recorded/ })
    ).toBeTruthy();
    expect(
      screen.getByRole("option", { name: /Count-calibrated run: Fast Screening · Succeeded · Calibrated to counts/ })
    ).toBeTruthy();
  });

  it("disclosed a cited failed run with a non-blocking warning — the citation stays selectable", () => {
    renderEditor({
      initialEvidenceRunId: "run-failed",
      evidenceRunDisclosure: failedRunDisclosure,
      modelingEvidence: {
        runId: "run-failed",
        runTitle: "Old corridor run",
        residentVmtPerCapita: null,
        vmtPerCapita: null,
        ghgTonsPerYear: null,
        ghgKgPerCapitaDay: null,
        hasVmt: false,
        hasGhg: false,
        kpiReadFailed: false,
      },
    });

    // The disclosure line beside the citation (also in the synthesized option
    // for the out-of-window cited run, so more than one match is expected).
    expect(screen.getAllByText(/Fast Screening · Failed · Screening-grade/).length).toBeGreaterThan(0);
    // The warning is present AND says it is not a block.
    expect(screen.getByText(/This cited run failed/)).toBeTruthy();
    // TWO warnings now ride with a failed run, and they are independent facts:
    // the run did not finish, and the engine that produced it is screening-grade.
    // The engine caveat comes from the run-mode registry rather than a branch
    // naming this engine, so every warning here carries the "not a block" tail —
    // hence getAllByText. A single-match query would silently start failing the
    // day a second caveat became correct, which is what happened.
    const notABlock = screen.getAllByText(/The warning is disclosure, not a block/);
    expect(notABlock.length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(/Screening-grade prototype output\. Do not treat it as behavioral demand/)
    ).toBeTruthy();

    // NEVER RESTRICT: the select stays enabled, the cited run (outside the
    // picker window) is represented as the selected option, and no offered run
    // was removed.
    const select = screen.getByLabelText(/Representative model run/) as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect(select.value).toBe("run-failed");
    expect(select.options.length).toBe(4); // none + cited + 2 offered
  });

  it("warns on a sketch-grade citation without refusing it", () => {
    renderEditor({
      initialEvidenceRunId: "run-sketch",
      evidenceRunDisclosure: {
        engineKey: "sketch_abm",
        status: "succeeded",
        claimStatus: null,
        claimReadFailed: false,
        runReadFailed: false,
      },
    });

    expect(screen.getByText(/roughly 56% below the CARB reference/)).toBeTruthy();
    const select = screen.getByLabelText(/Representative model run/) as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect(select.value).toBe("run-sketch");
  });
});

/**
 * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER — and this page is the
 * sharpest case in the product, because the reader is a member of the public.
 *
 * The page destructured only `data` from its two reads, so a failed query and an
 * empty plan arrived identically as `[]`. The page then told a resident "No
 * projects have been published for this plan yet." — an agency publicly stating
 * it has funded nothing, caused by a dropped column or a policy change. Funding
 * lines vanished the same way, silently, with a comment rationalising the
 * silence ("a project with none simply shows no funding line").
 *
 * These tests drive the REAL page with a failing read, which is the path nothing
 * exercised before.
 */
describe("public plan page — a failed read is disclosed, never rendered as absence", () => {
  // The page requires a share token of at least 8 characters before it reads
  // anything; a shorter one 404s and never reaches the failure path.
  const SHARE_TOKEN = "public-share-token-1";

  beforeEach(() => {
    vi.clearAllMocks();
    seedPublicPageData();
  });

  it("does not tell the public the plan has no projects when the read failed", async () => {
    tableErrors.project_rtp_cycle_links = { message: "permission denied for table" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.queryByText(/No projects have been published for this plan yet/)).toBeNull();
    expect(screen.getByText(/The project list could not be loaded/)).toBeTruthy();
    expect(screen.getByText(/does not mean the plan has no projects/)).toBeTruthy();
  });

  it("lists all 1,001 projects of a plan past the server's 1,000-row cap", async () => {
    const [first] = tableData.project_rtp_cycle_links as Array<{ projects: Record<string, unknown> }>;
    tableData.project_rtp_cycle_links = Array.from({ length: 1001 }, (_, index) => ({
      ...first,
      id: `link-${index + 1}`,
      projects: { ...first.projects, id: `p${index + 1}`, name: `Published project ${index + 1}` },
    }));

    const { container } = render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(container.textContent).toContain("Published project 1001");
  });

  it("discloses the failure at the top of the page, in the reader's terms", async () => {
    tableErrors.project_rtp_cycle_links = { message: "permission denied for table" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText(/Partial plan data unavailable/)).toBeTruthy();
    expect(screen.getByText(/could not read the projects in this plan/)).toBeTruthy();
    // An empty list elsewhere is explicitly disowned as a finding.
    expect(screen.getByText(/would not mean the records are absent/)).toBeTruthy();
  });

  it("never shows the database's own message to the public", async () => {
    tableErrors.project_rtp_cycle_links = { message: "permission denied for relation projects" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    // Operator detail belongs in logs and operator surfaces, not on a page a
    // resident reads. Disclosing THAT it failed is the honesty requirement;
    // disclosing HOW is an information leak.
    expect(screen.queryByText(/permission denied/)).toBeNull();
  });

  it("shows committed funding to the cent rather than rounding it without saying so", async () => {
    const links = tableData.project_rtp_cycle_links as Array<{ projects: { id: string } }>;
    tableData.funding_awards = [{ project_id: links[0].projects.id, title: "State grant", awarded_amount: "1200.55" }];

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText("Committed funding").parentElement).toHaveTextContent("$1,200.55 across 1 award");
  });

  it.each([[50, "$50"], [100, "$0"]] as const)("shows the commitment after a $%i release on the public plan", async (release, net) => {
    const links = tableData.project_rtp_cycle_links as Array<{ projects: { id: string } }>;
    tableData.funding_awards = [{ project_id: links[0].projects.id, title: "State grant", awarded_amount: 100,
      spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: release }];
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));
    const fields = selectCalls.funding_awards[0].split(",").map(field => field.trim());
    expect(fields).toEqual(expect.arrayContaining(["awarded_amount", "spending_status", "closure_basis", "closure_released_amount"]));
    const line = screen.getByText("Committed funding").parentElement;
    expect(line).toHaveTextContent(`Committed funding: ${net} ($${release}.00 released at closeout)`);
    expect(line).toHaveTextContent("$100 in recorded award limits before releases");
  });

  it("does not tell the public that a rescinded award is committed", async () => {
    const links = tableData.project_rtp_cycle_links as Array<{ projects: { id: string } }>;
    const terms = { project_id: links[0].projects.id, currency_code: "USD", current_handoff_revision_id: "rev", latest_handoff_revision_id: "rev" };
    tableData.funding_awards = [
      { ...terms, title: "Standing grant", awarded_amount: "1200.55", current_terms: { state: "source_confirmed" } },
      { ...terms, title: "Lost grant", awarded_amount: "9000.00", current_terms: { state: "rescinded" } },
    ];

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText("Committed funding").parentElement).toHaveTextContent("$1,200.55 across 1 award");
  });

  it("discloses a failed funding read rather than dropping the money silently", async () => {
    tableErrors.funding_awards = { message: "column awarded_amount does not exist" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText(/committed funding for these projects/)).toBeTruthy();
    // The projects themselves still render — one failed read does not blank a
    // page that otherwise loaded. That is the whole reason the helper collects
    // failures instead of throwing.
    expect(screen.getByText("Corridor improvements")).toBeTruthy();
    expect(screen.getByText("Trail network")).toBeTruthy();
  });

  it("stays silent when every read succeeded", async () => {
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.queryByText(/Partial plan data unavailable/)).toBeNull();
    expect(screen.queryByText(/could not be loaded, so it is not shown/)).toBeNull();
  });
});

/**
 * A 404 ON A FAILED READ IS THE SAME DEFECT WEARING A DIFFERENT FACE.
 *
 * The share-token lookup is this page's gate, and it discarded its `error`, so a
 * failed read arrived as `null` — indistinguishable from a token that is wrong,
 * revoked, or whose sharing was switched off. The page then called `notFound()`,
 * which tells a resident an agency's published plan DOES NOT EXIST because a
 * column was dropped or a policy changed. "Not found" and "could not be read"
 * are different facts and only one of them is knowable here.
 *
 * These tests drive the REAL page through both branches, because the whole point
 * is that the two must stay distinguishable — a page that always 404s and a page
 * that never 404s would each pass half of this.
 */
describe("public plan page — a failed gate read may not 404 as 'this plan does not exist'", () => {
  const SHARE_TOKEN = "public-share-token-1";

  beforeEach(() => {
    vi.clearAllMocks();
    seedPublicPageData();
  });

  it("still 404s when the read SUCCEEDED and no such shared plan exists", async () => {
    // A wrong or revoked token: the read worked and genuinely found nothing.
    tableData.rtp_cycles = null;

    await expect(
      PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) })
    ).rejects.toThrow("notFound");
    expect(notFoundMock).toHaveBeenCalled();
  });

  it("does not 404 when the plan lookup failed", async () => {
    tableErrors.rtp_cycles = { message: "permission denied for table rtp_cycles" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("renders the page shell and says the plan could not be READ, not that it is gone", async () => {
    tableErrors.rtp_cycles = { message: "permission denied for table rtp_cycles" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText(/Plan unavailable/)).toBeTruthy();
    expect(
      screen.getByText(/does not mean the plan is missing, unpublished, or withdrawn/)
    ).toBeTruthy();
    // And it must not fall through into the ordinary body, where the empty
    // project list would state the absence this page cannot know.
    expect(screen.queryByText(/No projects have been published for this plan yet/)).toBeNull();
  });

  it("never shows the database's own message to the public on the failure shell", async () => {
    tableErrors.rtp_cycles = { message: "permission denied for table rtp_cycles" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.queryByText(/permission denied/)).toBeNull();
    expect(screen.queryByText(/rtp_cycles/)).toBeNull();
  });

  it("shows no failure shell at all when the plan loads", async () => {
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.queryByText(/Plan unavailable/)).toBeNull();
    expect(screen.getByText("Example Region RTP 2050")).toBeTruthy();
    expect(notFoundMock).not.toHaveBeenCalled();
  });
});

describe("public plan page — the per-cycle project map (decision #1's public half)", () => {
  /**
   * The operator's cycle page got the map in C-4a; the public share page — the
   * surface decision #1 actually named — did not, and the members-only map
   * route answers a resident 401. The page therefore builds the SAME payload
   * with the SAME lib builder from its own service-role read, and these tests
   * pin the three things that could quietly rot: the read's filters (they are
   * the entire access control on a service-role page), the shared projection,
   * and the copy variant (a resident must not be instructed to go edit
   * projects they cannot open).
   */
  const SHARE_TOKEN = "public-share-token-1";

  beforeEach(() => {
    seedPublicPageData();
    // The map read and the list read hit the same table; one fixture row
    // carries the union of both projections (extra fields are harmless to the
    // list read, and a mocked client returns the fixture whatever was asked).
    tableData.project_rtp_cycle_links = [
      {
        id: "link-1",
        project_id: "p1",
        portfolio_role: "constrained",
        horizon_band_id: null,
        estimated_cost: "12000000",
        cost_basis_year: 2026,
        priority_rationale: "Rationale A",
        priority_scores: { vmt_reduction: 3 },
        evidence_model_run_id: null,
        projects: {
          id: "p1",
          workspace_id: WORKSPACE_ID,
          name: "Corridor improvements",
          status: "active",
          summary: null,
          latitude: 39.25,
          longitude: -121.05,
        },
      },
    ];
  });

  it("renders the agency's own project map for the resident", async () => {
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText("Programmed project locations")).toBeTruthy();
  });

  it("asks with the shared projection and scopes by BOTH cycle and workspace", async () => {
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    const { RTP_CYCLE_PROJECT_MAP_COLUMNS } = await import(
      "@/lib/cartographic/rtp-cycle-project-layer"
    );
    const linkSelects = selectCalls.project_rtp_cycle_links ?? [];
    const mapReadIndex = linkSelects.indexOf(RTP_CYCLE_PROJECT_MAP_COLUMNS);
    expect(mapReadIndex, "no read used the shared map projection").toBeGreaterThanOrEqual(0);

    // The filters ARE the access control here: the page runs on the service
    // role, and the workspace scope is what keeps a link row whose workspace
    // diverged from its cycle's off a public page.
    const mapReadFilters = (filterCalls.project_rtp_cycle_links ?? [])[mapReadIndex] ?? [];
    expect(mapReadFilters).toEqual(expect.arrayContaining(["rtp_cycle_id", "workspace_id"]));
  });

  it("EVERY links read and the awards read carry the workspace scope, not just the map's", async () => {
    // Found 2026-08-16: the map read above was scoped and mutation-tested while
    // the project LIST read three lines from it was not, so a link row forged
    // from another workspace (RLS permits inserting one whose workspace_id is
    // the forger's own against any cycle id) published that workspace's project
    // names and award amounts on a resident-facing page. The scope is per-read;
    // guarding one read proves nothing about its neighbour.
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    const linkReads = filterCalls.project_rtp_cycle_links ?? [];
    expect(linkReads.length, "no project_rtp_cycle_links read happened").toBeGreaterThan(0);
    for (const [index, readFilters] of linkReads.entries()) {
      expect(readFilters, `project_rtp_cycle_links read #${index} lost its workspace scope`).toContain(
        "workspace_id"
      );
    }
    const awardReads = filterCalls.funding_awards ?? [];
    expect(awardReads.length, "the awards read never happened").toBeGreaterThan(0);
    for (const [index, readFilters] of awardReads.entries()) {
      expect(readFilters, `funding_awards read #${index} lost its workspace scope`).toContain("workspace_id");
    }
  });

  /**
   * The link-row workspace filter keeps a link forged against this cycle off
   * the page, but not a link this workspace made to ANOTHER workspace's
   * project: the embed is read through the service role, so it returns that
   * project's name, status and site whatever workspace it belongs to. The
   * database does not refuse such a row yet (KI-2026-11-02-053).
   */
  it("drops a linked project from another workspace from the lists and the map", async () => {
    tableData.project_rtp_cycle_links = [
      ...(tableData.project_rtp_cycle_links as Array<Record<string, unknown>>),
      {
        id: "link-foreign",
        project_id: "p-foreign",
        portfolio_role: "constrained",
        horizon_band_id: null,
        estimated_cost: "9000000",
        cost_basis_year: 2026,
        priority_rationale: "Another agency's rationale",
        priority_scores: { vmt_reduction: 3 },
        evidence_model_run_id: null,
        projects: {
          id: "p-foreign",
          workspace_id: OTHER_WORKSPACE_ID,
          name: "Another agency's interchange",
          status: "active",
          summary: "Another agency's unpublished summary",
          latitude: 38.5,
          longitude: -121.5,
        },
      },
    ];

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.queryByText("Another agency's interchange")).toBeNull();
    expect(screen.queryByText(/Another agency's unpublished summary/)).toBeNull();
    expect(screen.queryByText(/Another agency's rationale/)).toBeNull();
    expect(screen.getAllByText("Corridor improvements").length).toBeGreaterThan(0);

    expect(mapBuilderCalls.length, "the map builder was never called").toBe(1);
    const mapLinkIds = (mapBuilderCalls[0].rows as Array<{ id: string }>).map((row) => row.id);
    expect(mapLinkIds).toEqual(["link-1"]);
  });

  it("asks for each linked project's workspace on the list read and the map read", async () => {
    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    // The list read asks page by page, so its columns appear more than once.
    const linkSelects = new Set(selectCalls.project_rtp_cycle_links);
    expect(linkSelects.size).toBe(2);
    for (const columns of linkSelects) {
      expect(columns).toMatch(/projects\([^)]*\bworkspace_id\b[^)]*\)/);
    }
  });

  it("does not instruct the resident to go place projects", async () => {
    // Same plan, no located projects: the honest empty state renders, but the
    // operator instruction ("Open a project from the lists above…") is copy
    // for somebody who can act on it, and a resident cannot.
    tableData.project_rtp_cycle_links = [
      {
        ...(tableData.project_rtp_cycle_links as Array<Record<string, unknown>>)[0],
        projects: {
          id: "p1",
          workspace_id: WORKSPACE_ID,
          name: "Corridor improvements",
          status: "active",
          summary: null,
          latitude: null,
          longitude: null,
        },
      },
    ];

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    expect(screen.getByText(/No project locations recorded/)).toBeTruthy();
    expect(screen.queryByText(/Open a project from the lists above/)).toBeNull();
    expect(screen.queryByText(/Attach projects to this cycle/)).toBeNull();
  });

  it("renders no map over a failed read, and the banner says part is missing", async () => {
    tableErrors.project_rtp_cycle_links = { message: "permission denied for table" };

    render(await PublicRtpWhyPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));

    // Mounting the map over a failed read would draw an empty plan — the
    // exact claim a failed read may not make.
    expect(screen.queryByText("Programmed project locations")).toBeNull();
    expect(screen.getByText(/Partial plan data unavailable/)).toBeTruthy();
  });
});
