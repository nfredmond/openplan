import { exactCountResult } from "./helpers/exact-count-result";
import { attemptInstrumentFixture } from "./fixtures/attempt-instruments";
import { ATTEMPT_INSTRUMENT_PROJECTION } from "@/lib/models/attempt-instrument-read";
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stripSourceComments } from "@/test/helpers/source-text";

// The real server-page binding helper retains its production server boundary.
vi.mock("server-only", () => ({}));

// This suite owns a different report path. An unexpected guided verification
// must fail instead of reaching private artifact readers or service credentials.
vi.mock("@/lib/reports/guided-comparison-server", () => ({
  verifyGuidedComparisonReport: vi.fn(() => { throw new Error("Unexpected guided comparison verification"); }),
}));

/**
 * A REPORT-LANE RUN CITATION MUST TRAVEL WITH ITS CLAIM TIER, AND A CITATION
 * MAY NEVER SILENTLY DISAPPEAR.
 *
 * Two defects, one file, because they are the same seam.
 *
 * 1. THE TIER. `loadRtpEvidenceRunDisclosures` has resolved engine + status +
 *    claim tier for cited runs since the RTP lane settled "disclose, never
 *    restrict", and the PUBLIC plan page renders that line beside every
 *    citation. The report lane cited the same `model_runs` rows carrying engine
 *    and status only — so one run described itself with a claim tier on the
 *    public page and without one in the packet an agency hands a funder. The
 *    fix wires the SHARED loader in rather than growing a second, weaker
 *    disclosure in the report lane.
 *
 * 2. THE SILENT LOSS. `resolveCitedRuns` answered `[]` on a query error and
 *    `buildTypedRunCitations` dropped every link whose row was missing, so a
 *    broken `model_runs` read deleted citations from a report's own list of what
 *    it cited — with nothing on screen to say so. "No cited runs" is a claim
 *    about the world; a failed read cannot make it.
 *
 * NOTHING HERE STUBS THE THING IT IS NAMED FOR. The page test drives the REAL
 * `/reports/[reportId]` page through the REAL `resolveCitedRuns` against a fake
 * Supabase client that answers by TABLE NAME, so a named table can be made to
 * fail the way a real outage does. The packet tests run the REAL
 * `withCitedModelRunClaimTiers` against that same client and feed its OUTPUT
 * into the REAL `buildReportHtml` — the tier the packet renders is one the
 * loader actually produced, not one a fixture described.
 *
 * MUTATIONS RUN (2026-08-04), each reverted after:
 *   - restoring `if (!modelRun) return null;` in `buildTypedRunCitations`
 *     -> "surfaces a cited model run whose lookup failed" fails: the citation is
 *        absent from the rendered page.
 *   - deleting the `loadRtpEvidenceRunDisclosures` call from `resolveCitedRuns`
 *     -> "asks modeling_claim_decisions for the tier it discloses" and the tier
 *        assertions fail: the claim read never happens.
 *   - removing the `claimTierLine` row from `citedModelRunMarkup`
 *     -> the two packet tests fail: the tier is missing from the generated HTML.
 *   - making `citedModelRunClaimTierLine` return the label on a failed read
 *     -> "a failed claim-tier read is not rendered as 'not recorded'" fails.
 */

// ---------------------------------------------------------------------------
// A fake Supabase client that routes on TABLE NAME and records every select
// string. A mocked client hands back the fixture whatever columns were asked
// for, so asserting the PROJECTION is the only way to catch a dropped column;
// and a named table can be made to answer with an error, which is the only way
// to exercise the failure path a planner actually hits.
// ---------------------------------------------------------------------------

const report_delivery_identity = { digest: "a".repeat(64) };
const selectCalls: Record<string, string[]> = {};
let tableData: Record<string, unknown>;
let tableErrors: Record<string, { message: string; code?: string }>;

type FakeResult = { data: unknown; count?: number | null; error: { message: string; code?: string } | null };

function fakeQuery(tableName: string) {
  let rangeStart = 0;
  let rangeEnd: number | undefined;
  const resolveResult = (): FakeResult => {
    const error = tableErrors[tableName];
    // A failed read carries no rows. Returning the fixture AND an error would
    // let a surface look correct while ignoring the error entirely.
    if (error) return { data: null, error };
    const seeded = tableData[tableName];
    if (seeded instanceof Error) throw seeded;
    return { ...exactCountResult({ data: seeded === undefined ? [] : seeded, error: null }), data: Array.isArray(seeded) ? seeded.slice(rangeStart, rangeEnd) : seeded === undefined ? [] : seeded };
  };
  const q: Record<string, unknown> = {};
  q.range = (from: number, to: number) => { rangeStart = from; rangeEnd = to + 1; return q; };
  for (const method of ["eq", "in", "order", "limit", "not", "is", "gte", "lte", "or", "neq"]) {
    q[method] = () => q;
  }
  // The report page reads the newest file's contents by id, as one row.
  q.maybeSingle = async () => {
    const result = resolveResult();
    return tableName === "report_artifacts" && Array.isArray(result.data) ? { ...result, data: result.data[0] ?? null } : result;
  };
  q.single = async () => resolveResult();
  q.then = (resolve: (value: FakeResult) => unknown) => Promise.resolve(resolveResult()).then(resolve);
  return q;
}

function makeFakeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    from: (tableName: string) => ({
      select: (columns: string) => {
        (selectCalls[tableName] ??= []).push(columns);
        return fakeQuery(tableName);
      },
    }),
  };
}

const createClientMock = vi.fn(async () => makeFakeClient());
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClientMock(),
}));

vi.mock("@/lib/operations/workspace-summary", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations/workspace-summary")>(
    "@/lib/operations/workspace-summary"
  );
  return {
    ...actual,
    loadWorkspaceOperationsSummaryForWorkspace: (...args: unknown[]) =>
      loadWorkspaceOperationsSummaryForWorkspaceMock(...args),
  };
});

vi.mock("@/components/reports/report-detail-controls", () => ({
  ReportDetailControls: () => <div data-testid="report-detail-controls" />,
}));

import ReportDetailPage from "@/app/(app)/reports/[reportId]/page";
import {
  buildProjectStageGateSnapshot,
  buildProjectStageGateSummary,
} from "@/lib/stage-gates/summary";
import { buildReportHtml, type ReportGenerationData } from "@/lib/reports/html";
import {
  buildTypedRunCitations,
  resolveCitedRuns,
  withCitedModelRunClaimTiers,
  type ReportRunCitationLink,
} from "@/lib/reports/run-citations";

const REPORT_ROW = {
  id: "72000000-0000-4000-8000-000000000001",
  workspace_id: "workspace-1",
  project_id: "project-1",
  rtp_cycle_id: null,
  engagement_campaign_id: null,
  title: "Corridor Screening Packet",
  report_type: "project_status",
  status: "generated",
  summary: "Screening packet.",
  generated_at: "2026-05-01T12:00:00.000Z",
  latest_artifact_url: null,
  latest_artifact_kind: "html",
  created_at: "2026-04-01T12:00:00.000Z",
  updated_at: "2026-05-01T12:00:00.000Z",
};

const PROJECT_ROW = {
  id: "project-1",
  workspace_id: "workspace-1",
  name: "Downtown Corridor",
  summary: "Corridor study.",
  status: "active",
  plan_type: "corridor",
  delivery_phase: "planning",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-04-01T00:00:00.000Z",
};

/** One report_runs link citing one worker model run. */
const CITATION_LINK: ReportRunCitationLink = {
  id: "report-run-1",
  report_id: "72000000-0000-4000-8000-000000000001",
  run_id: null,
  model_run_id: "model-run-1",
  county_run_id: null,
  sort_order: 0,
};

const MODEL_RUN_ROW = {
  id: "model-run-1",
  workspace_id: "workspace-1",
  project_id: "project-1",
  run_title: "2050 Baseline Assignment",
  engine_key: "sketch_abm",
  status: "succeeded",
  created_at: "2026-04-15T00:00:00.000Z",
  result_summary_json: { vmt_per_capita: 21.4 },
};

function seedPage(overrides: Record<string, unknown> = {}) {
  tableData = {
    reports: REPORT_ROW,
    projects: PROJECT_ROW,
    workspaces: { id: "workspace-1", name: "Region Agency" },
    report_sections: [],
    report_runs: [CITATION_LINK],
    report_artifacts: [],
    runs: [],
    model_runs: [MODEL_RUN_ROW],
    county_runs: [],
    modeling_claim_decisions: [{ model_run_id: "model-run-1", claim_status: "screening_grade" }],
    ...overrides,
  };
  tableErrors = {};
}

/**
 * The linked-run card in `ReportCompositionAudit` heads each citation with its
 * title. A reader without edit access also gets the saved evidence panel on
 * this tab, which names runs from the project's picker list. This file's fake
 * ignores that list's project filter, so the checks below read the audit card.
 */
const auditRunTitle = () => screen.queryByRole("heading", { level: 3, name: MODEL_RUN_ROW.run_title });

/**
 * The report page is tabbed, and this file renders only the open tab (`helpers/open-tab-only`). The cited
 * runs and their claim tiers are listed by `ReportCompositionAudit`, on the
 * "evidence" tab, so that is the default here. The notice above the tab strip
 * renders on every tab.
 */
type ReportTabKey = "packet" | "evidence" | "history";
const REPORT_TABS: readonly ReportTabKey[] = ["packet", "evidence", "history"];

async function renderReportPage(tab: ReportTabKey = "evidence") {
  render(
    await ReportDetailPage({
      params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve({ tab }),
    })
  );
}

/**
 * For an assertion that something appears NOWHERE on the page (an operator's
 * database message, say). Before the page was tabbed one render covered every
 * panel; now each tab has to be rendered and checked in turn.
 */
async function expectOnNoReportTab(pattern: RegExp) {
  for (const tab of REPORT_TABS) {
    await renderReportPage(tab);
    expect(screen.queryByText(pattern), `on the ${tab} tab`).not.toBeInTheDocument();
    cleanup();
  }
}

/** The fake client, used directly by the loader-level tests. */
function client() {
  return makeFakeClient() as unknown as Parameters<typeof resolveCitedRuns>[0];
}

describe("report-lane run citations carry their claim tier", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(selectCalls)) delete selectCalls[key];
    seedPage();
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      posture: "under control",
      headline: "Workspace clear",
      detail: "No workspace command pressure in this fixture.",
      nextCommand: null,
      nextActions: [],
      commandQueue: [],
      fullCommandQueue: [],
      counts: {},
    });
  });

  describe("the real /reports/[reportId] page", () => {
    it.each(REPORT_TABS)("discloses unavailable citation links without empty findings on %s", async (tab) => {
      tableErrors.report_runs = { message: "PRIVATE report_runs diagnostic" };
      await renderReportPage(tab);
      expect(screen.getByText(/Reload this report before changing its evidence selections/)).toBeInTheDocument();
      expect(screen.queryByTestId("report-detail-controls")).not.toBeInTheDocument();
      expect(document.body).not.toHaveTextContent("PRIVATE report_runs diagnostic");
      expect(screen.queryByText("No linked runs")).not.toBeInTheDocument();
      expect(screen.queryByText("No linked model run")).not.toBeInTheDocument();
      expect(screen.queryByText(/This packet does not cite a model run/)).not.toBeInTheDocument();
      if (tab === "evidence") {
        expect(screen.getByText("Linked runs are unavailable because the saved citation links could not be read.")).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: /Packet sections/ })).toBeInTheDocument();
      }
      if (tab === "history") expect(screen.getByText(/The run audit is unavailable/)).toBeInTheDocument();
    });

    it("starts model lookups with analysis runs and safety choices with imagery", async () => {
      seedPage({ report_runs: [CITATION_LINK, { ...CITATION_LINK, id: "other", run_id: "analysis-1", model_run_id: null }] });
      const observed: string[] = [];
      for (const [first, next] of [["runs", "model_runs"], ["aerial_artifact_custody", "safety_crash_ingests"]]) {
        Object.defineProperty(tableData, first, { get() {
          if (selectCalls[next]?.length) observed.push(next);
          return [];
        } });
      }
      await renderReportPage();
      expect(observed).toEqual(["model_runs", "safety_crash_ingests"]);
    });

    it("retains complete empty citation findings on evidence and history", async () => {
      seedPage({ report_runs: [] });
      await renderReportPage("evidence");
      expect(screen.getByText("No linked runs")).toBeInTheDocument();
      expect(screen.queryByText(/Linked runs are unavailable because/)).not.toBeInTheDocument();
      cleanup();
      await renderReportPage("history");
      expect(screen.getByText("No linked model run")).toBeInTheDocument();
      expect(screen.queryByText(/The run audit is unavailable/)).not.toBeInTheDocument();
    });

    it("keeps retained audits and artifact links when live citation links fail", async () => {
      tableData.report_artifacts = [{ report_delivery_identity, id: "saved-artifact", artifact_kind: "html", generated_at: "2026-05-01T12:00:00Z", storage_path: null,
        metadata_json: { runAudit: [{ runId: "retained-run", gate: { decision: "PASS", missingArtifacts: [] } }], sourceContext: { linkedRunCount: 3 } } }];
      tableErrors.report_runs = { message: "PRIVATE retained citation diagnostic" };
      await renderReportPage("evidence");
      expect(screen.getByRole("link", { name: /Download HTML/ })).toHaveAttribute("href",
        "/api/reports/72000000-0000-4000-8000-000000000001/artifacts/saved-artifact/download");
      cleanup();
      await renderReportPage("history");
      expect(screen.getByText("Run retained")).toBeInTheDocument();
      expect(screen.getByText(/Gate decision: PASS/)).toBeInTheDocument();
      expect(screen.getByText(/3 runs,/)).toBeInTheDocument();
      expect(screen.queryByText(/The run audit is unavailable/)).not.toBeInTheDocument();
      expect(document.body).not.toHaveTextContent("PRIVATE retained citation diagnostic");
    });

    it.each(["missing", "legacy zero", "summary zero", "summary count"] as const)(
      "distinguishes retained citation counts from unknown live counts: %s", async (kind) => {
        const sourceContext = kind === "legacy zero" ? { linkedRunCount: 0 }
          : kind === "summary zero" ? { evidenceChainSummary: { linkedRunCount: 0 } }
          : kind === "summary count" ? { evidenceChainSummary: { linkedRunCount: 4 } } : {};
        tableData.report_artifacts = [{ report_delivery_identity, id: "count-artifact", artifact_kind: "html", generated_at: "2026-05-01T12:00:00Z", metadata_json: { sourceContext } }];
        tableErrors.report_runs = { message: "PRIVATE count read diagnostic" };
        await renderReportPage("history");
        const expected = kind === "missing" ? "Unavailable" : kind === "summary count" ? "4" : "0";
        expect(within(screen.getByText("Linked runs").parentElement!).getByText(expected)).toBeInTheDocument();
        if (kind === "missing") expect(screen.getByText(/^Unavailable runs,/)).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent("PRIVATE count read diagnostic");
        expect(screen.queryByText("No linked model run")).not.toBeInTheDocument();
      });

    it.each(["present", "unreadable", "county", "analysis", "mixed"] as const)(
      "counts saved links separately from resolved run details for %s evidence", async (kind) => {
        const county = { ...CITATION_LINK, id: "county-link", model_run_id: null, county_run_id: "county-1", sort_order: 1 };
        const analysis = { ...CITATION_LINK, id: "analysis-link", model_run_id: null, run_id: "analysis-1", sort_order: 2 };
        const links = kind === "mixed" ? [CITATION_LINK, county, analysis] :
          [kind === "county" ? county : kind === "analysis" ? analysis : CITATION_LINK];
        seedPage({ report_runs: links });
        if (kind === "unreadable") tableErrors.model_runs = { message: "private model query error" };
        await renderReportPage("packet");
        const label = screen.getByText("Linked runs", { selector: ".module-summary-label" });
        expect(label.nextElementSibling?.textContent).toBe(String(links.length));
        expect(document.body).not.toHaveTextContent("private model query error");
        cleanup();
        await renderReportPage("history");
        expect(screen.getByText("Linked-run audit unavailable")).toBeInTheDocument();
        expect(screen.queryByText("No linked model run")).not.toBeInTheDocument();
        expect(screen.queryByText("No model run is cited in this report.")).not.toBeInTheDocument();
      }
    );

    it.each(["matched", "missing", "foreign", "error", "different ID"] as const)(
      "keeps a saved analysis citation visible when its detail is %s", async (state) => {
        const row = { id: state === "different ID" ? "another" : "analysis-1",
          workspace_id: state === "foreign" ? "workspace-2" : "workspace-1", title: "Saved source corridor",
          summary_text: null, metrics: {}, created_at: "2026-04-15T00:00:00Z" };
        seedPage({ report_runs: [{ ...CITATION_LINK, run_id: "analysis-1", model_run_id: null }], runs: state === "missing" ? [] : [row] });
        if (state === "error") tableErrors.runs = { message: "private analysis read error" };
        await renderReportPage("evidence");
        expect(selectCalls.runs).toEqual(["id, workspace_id, title, summary_text, metrics, created_at"]);
        expect(screen.queryByText("No linked runs")).not.toBeInTheDocument();
        expect(document.body).not.toHaveTextContent("private analysis read error");
        if (state === "matched") {
          expect(screen.getByText("Saved source corridor")).toBeInTheDocument();
          expect(screen.queryByText(/Analysis details unavailable/)).not.toBeInTheDocument();
        } else {
          expect(screen.queryByText("Saved source corridor")).not.toBeInTheDocument();
          expect(screen.getByText("Analysis details unavailable for 1 saved run.")).toBeInTheDocument();
        }
      }
    );

    it("shows all missing analysis details after a thrown read and retains the model disclosure", async () => {
      const links = ["a", "b"].map((id, index) => ({
        ...CITATION_LINK, id: "link-" + id, run_id: id, model_run_id: null, sort_order: index + 1,
      }));
      seedPage({ report_runs: [CITATION_LINK, ...links] });
      tableData.runs = new Error("private analysis connection failure");
      await renderReportPage("evidence");
      expect(screen.getByText("Analysis details unavailable for 2 saved runs.")).toBeInTheDocument();
      expect(auditRunTitle()).toBeInTheDocument();
      expect(screen.getByText(/roughly 56% below the CARB reference/i)).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent("private analysis connection failure");
    });

    it("counts typed links in the live evidence summary when the file has no stored count", async () => {
      tableData.report_artifacts = [{ report_delivery_identity, id: "saved-artifact", artifact_kind: "html", generated_at: "2026-05-01T12:00:00Z",
        storage_path: null, metadata_json: { sourceContext: { reportOrigin: "manual" } } }];
      await renderReportPage("history");
      expect(screen.getByText(/1 run,/)).toBeInTheDocument();
      const counts = screen.getAllByText("Linked runs", { selector: "p" });
      expect(counts.some((label) => label.nextElementSibling?.textContent === "1")).toBe(true);
      cleanup();
      await renderReportPage("packet");
      expect(screen.getByRole("region", { name: "Saved evidence summary" })).toHaveTextContent("1 linked run");
    });

    it("distinguishes a retained nonempty run count from a newly empty report", async () => {
      seedPage({ report_runs: [], report_artifacts: [{ report_delivery_identity, id: "retained-artifact", artifact_kind: "html",
        generated_at: "2026-05-01T12:00:00Z", storage_path: null,
        metadata_json: { sourceContext: { evidenceChainSummary: { linkedRunCount: 3 } } } }] });
      await renderReportPage("history");
      expect(screen.getByText("Linked-run audit unavailable")).toBeInTheDocument();
      expect(screen.queryByText("No linked model run")).not.toBeInTheDocument();
      expect(screen.getByText(/3 runs,/)).toBeInTheDocument();
      cleanup();
      await renderReportPage("packet");
      const label = screen.getByText("Linked runs", { selector: ".module-summary-label" });
      expect(label.nextElementSibling?.textContent).toBe("0");
    });

    it.each(["matched", "foreign workspace", "foreign project", "no project", "missing scope"] as const)(
      "scopes model evidence on the Evidence tab to the report project for %s", async (scope) => {
        seedPage({ reports: scope === "no project" ? { ...REPORT_ROW, project_id: null } : REPORT_ROW,
          model_runs: [{ ...MODEL_RUN_ROW, workspace_id: scope === "foreign workspace" ? "workspace-2" : "workspace-1",
            project_id: scope === "missing scope" ? null : scope === "foreign project" ? "project-2" : "project-1" }] });
        await renderReportPage("evidence");
        expect(selectCalls.model_runs).toContain("id, workspace_id, project_id, run_title, engine_key, status, created_at");
        if (scope === "matched") {
          expect(auditRunTitle()).toBeInTheDocument();
          expect(screen.getByText(/roughly 56% below the CARB reference/i)).toBeInTheDocument();
        } else {
          expect(screen.getByText("Model run")).toBeInTheDocument();
          expect(auditRunTitle()).not.toBeInTheDocument();
          expect(screen.queryByText(/roughly 56% below the CARB reference/i)).not.toBeInTheDocument();
          expect(screen.getByText(/Cited run: no longer readable/i)).toBeInTheDocument();
        }
      }
    );

    it.each(["matched", "foreign", "missing", "error"] as const)(
      "retains the county link and limits its title to this workspace for %s", async (scope) => {
        seedPage({ report_runs: [{ ...CITATION_LINK, county_run_id: "county-1", model_run_id: null }],
          county_runs: [{ id: "county-1", run_name: "County source study", stage: "runtime-complete",
            workspace_id: scope === "foreign" ? "workspace-2" : scope === "missing" ? null : "workspace-1" }] });
        if (scope === "error") tableErrors.county_runs = { message: "private county diagnostic" };
        await renderReportPage("evidence");
        expect(selectCalls.county_runs).toEqual(["id, workspace_id, run_name, stage, updated_at"]);
        expect(screen.getByText("County run")).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent("private county diagnostic");
        if (scope === "matched") expect(screen.getByText("County source study")).toBeInTheDocument();
        else {
          expect(screen.queryByText("County source study")).not.toBeInTheDocument();
          expect(screen.getByText(scope === "error" ? "Cited run: could not be read" : "Cited run: no longer readable")).toBeInTheDocument();
        }
      }
    );

    it.each([
      ["model", "PGRST205", "Could not find the table 'public.model_runs' in the schema cache", true],
      ["county", "42P01", 'relation "public.county_runs" does not exist', true],
      ["county", undefined, 'relation "county_runs" does not exist', true],
      ["model", "PGRST002", "Could not query the database for the schema cache", false],
      ["county", "PGRST205", "Could not find the table 'public.model_runs' in the schema cache", false],
      ["model", "42P01", 'relation "private.model_runs" does not exist', false],
      ["county", "42P01", 'relation "public.County_Runs" does not exist', false],
      ["model", "42703", 'column model_runs.engine_key does not exist', false],
      ["model", "42501", 'relation "public.model_runs" does not exist', false],
      ["model", undefined, 'relation "model_runs" does not exist during another operation', false],
    ] as const)("identifies the exact missing %s table before explaining a lookup failure for %s %s", async (kind, code, message, absent) => {
      const link = kind === "model" ? CITATION_LINK : { ...CITATION_LINK, county_run_id: "county-1", model_run_id: null };
      seedPage({ report_runs: [link] });
      tableErrors[kind === "model" ? "model_runs" : "county_runs"] = { code, message };
      await renderReportPage("evidence");
      expect(screen.getByText(absent ? "Cited run: not resolvable in this deployment" : "Cited run: could not be read")).toBeInTheDocument();
      expect(screen.getByText(kind === "model" ? "Model run" : "County run")).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(message);
    });

    it("asks modeling_claim_decisions for the tier it discloses", async () => {
      await renderReportPage();

      // The projection, not the fixture: an untyped client answers whatever was
      // asked for, so only the select string proves the column was requested.
      const claimSelects = selectCalls.modeling_claim_decisions ?? [];
      expect(claimSelects.length).toBeGreaterThan(0);
      expect(claimSelects.join(" | ")).toContain("claim_status");
      expect(claimSelects.join(" | ")).toContain("model_run_id");
    });

    it("surfaces a cited model run whose lookup failed instead of dropping it", async () => {
      // The whole model_runs read fails, the way an outage or an RLS change
      // presents. The link in report_runs still says this report cited a run.
      tableErrors = { model_runs: { message: "connection reset by peer" } };

      await renderReportPage();

      expect(screen.getByText(/Cited run: could not be read/i)).toBeInTheDocument();
      // And the operator's database message is not leaked onto the surface.
      expect(screen.queryByText(/connection reset by peer/i)).not.toBeInTheDocument();
      cleanup();
      await expectOnNoReportTab(/connection reset by peer/i);
    });

    it("renders the resolved citation by its own title when the read succeeds", async () => {
      await renderReportPage();

      expect(auditRunTitle()).toBeInTheDocument();
      expect(screen.queryByText(/could not be resolved/i)).not.toBeInTheDocument();
      cleanup();
      await expectOnNoReportTab(/could not be resolved/i);
    });

    /**
     * THE REACHABILITY ASSERTION. Resolving the tier and rendering it are two
     * different achievements, and this lane shipped the first without the
     * second: `resolveCitedRuns` carried `claimStatus` and `disclosureLine`
     * onto every citation while `ReportCompositionAudit` rendered
     * `${engineLabel} · ${status}` and read neither — so the tier was correct,
     * tested, and reached no planner. That is the shipped-invisible class, and
     * only an assertion against the RENDERED page can catch it.
     */
    it("puts the resolved claim tier on the planner's screen, not just on the object", async () => {
      await renderReportPage();

      // The whole shared disclosure line, engine + status + tier, as one
      // sentence — not three facts a panel reassembled its own way.
      expect(screen.getByText(/Sketch Activity Model · Succeeded · Screening-grade/i)).toBeInTheDocument();
      // And the engine caveat that travels with it.
      expect(screen.getByText(/roughly 56% below the CARB reference/i)).toBeInTheDocument();
    });

    it("says on screen that a tier could not be READ, rather than that none exists", async () => {
      tableErrors = { modeling_claim_decisions: { message: "permission denied for table modeling_claim_decisions" } };

      await renderReportPage();

      expect(screen.getByText(/claim tier could not be read/i)).toBeInTheDocument();
      expect(screen.queryByText(/no claim tier recorded/i)).not.toBeInTheDocument();
      // Operator detail stays off the surface even on an internal page here:
      // this sentence is for a planner deciding what the packet may claim.
      expect(screen.queryByText(/permission denied/i)).not.toBeInTheDocument();
      cleanup();
      await expectOnNoReportTab(/permission denied/i);
    });
  });

  describe("resolveCitedRuns + buildTypedRunCitations, driven for real", () => {
    it("puts the recorded claim tier on the citation's disclosure line", async () => {
      const resolution = await resolveCitedRuns(client(), [CITATION_LINK]);
      const citations = buildTypedRunCitations(
        [CITATION_LINK],
        resolution.citedModelRuns,
        resolution.citedCountyRuns,
        resolution
      );

      expect(citations).toHaveLength(1);
      expect(citations[0].claimStatus).toBe("screening_grade");
      expect(citations[0].disclosureLine).toContain("Screening-grade");
      // The same one-line shape the public plan page renders: engine, status, tier.
      expect(citations[0].disclosureLine).toContain("Succeeded");
      expect(citations[0].unresolved).toBeNull();
      // Disclose, never restrict: the engine's standing caveat rides along.
      expect(citations[0].warnings.length).toBeGreaterThan(0);
    });

    it("says a claim tier could not be READ, not that none is recorded", async () => {
      tableErrors = { modeling_claim_decisions: { message: "permission denied" } };

      const resolution = await resolveCitedRuns(client(), [CITATION_LINK]);
      const citations = buildTypedRunCitations(
        [CITATION_LINK],
        resolution.citedModelRuns,
        resolution.citedCountyRuns,
        resolution
      );

      expect(resolution.claimReadFailed).toBe(true);
      expect(citations[0].claimReadFailed).toBe(true);
      expect(citations[0].disclosureLine).toContain("could not be read");
      expect(citations[0].disclosureLine).not.toContain("not recorded");
    });

    it("reports no recorded tier as an absence, distinct from a failure", async () => {
      seedPage({ modeling_claim_decisions: [] });

      const resolution = await resolveCitedRuns(client(), [CITATION_LINK]);
      const citations = buildTypedRunCitations(
        [CITATION_LINK],
        resolution.citedModelRuns,
        resolution.citedCountyRuns,
        resolution
      );

      expect(resolution.claimReadFailed).toBe(false);
      expect(citations[0].claimStatus).toBeNull();
      expect(citations[0].disclosureLine).toContain("Claim tier not recorded");
      expect(citations[0].disclosureLine).not.toContain("could not be read");
    });

    it("names WHY a citation is unresolved when it is given the resolution", async () => {
      tableErrors = { model_runs: { message: "connection reset by peer" } };

      const resolution = await resolveCitedRuns(client(), [CITATION_LINK]);
      const citations = buildTypedRunCitations(
        [CITATION_LINK],
        resolution.citedModelRuns,
        resolution.citedCountyRuns,
        resolution
      );

      expect(resolution.modelRunsUnreadable).toBe(true);
      expect(resolution.modelRunsUnavailable).toBe(false);
      expect(citations).toHaveLength(1);
      expect(citations[0].unresolved).toBe("read-failed");
      expect(citations[0].disclosureLine).toContain("lookup failure");
    });

    it("keeps a deployment without the modeling tables distinct from a failure", async () => {
      // The pending-schema wording PostgREST answers with when the table is not
      // in the schema cache. That is "this deployment has no such module", which
      // is a different sentence from "the read broke".
      tableErrors = { model_runs: { message: 'relation "public.model_runs" does not exist' } };

      const resolution = await resolveCitedRuns(client(), [CITATION_LINK]);
      const citations = buildTypedRunCitations(
        [CITATION_LINK],
        resolution.citedModelRuns,
        resolution.citedCountyRuns,
        resolution
      );

      expect(resolution.modelRunsUnavailable).toBe(true);
      expect(resolution.modelRunsUnreadable).toBe(false);
      expect(citations[0].unresolved).toBe("module-unavailable");
    });
  });

  describe("the generated packet", () => {
    /** Minimal but REAL ReportGenerationData; only cited runs matter here. */
    function packetData(citedModelRuns: ReportGenerationData["citedModelRuns"]): ReportGenerationData {
      return {
        report: {
          id: "72000000-0000-4000-8000-000000000001",
          title: "Corridor Screening Packet",
          summary: null,
          report_type: "project_status",
          created_at: "2026-04-01T12:00:00.000Z",
        },
        workspace: { id: "workspace-1", name: "Region Agency" },
        project: PROJECT_ROW,
        runs: [],
        sections: [
          {
            id: "section-1",
            section_key: "run_summaries",
            title: "Run summaries",
            enabled: true,
            sort_order: 0,
            config_json: null,
          },
        ],
        deliverables: [],
        risks: [],
        issues: [],
        decisions: [],
        meetings: [],
        engagement: null,
        scenarioSetLinks: [],
        projectFundingSnapshot: null,
        projectRecordsSnapshot: {
          deliverables: { count: 0, latestTitle: null, latestAt: null },
          risks: { count: 0, latestTitle: null, latestAt: null },
          issues: { count: 0, latestTitle: null, latestAt: null },
          decisions: { count: 0, latestTitle: null, latestAt: null },
          meetings: { count: 0, latestTitle: null, latestAt: null },
        },
        // Built by the REAL stage-gate builders, not described: a hand-written
        // snapshot proves the assertion, only a built one proves the packet.
        stageGateSnapshot: buildProjectStageGateSnapshot(buildProjectStageGateSummary([], { templateId: "ca_stage_gates_v0_1" })),
        modelingEvidence: [],
        citedModelRuns,
      };
    }

    it("renders every retained method and attempt from the real reader", async () => {
      const records = Array.from({ length: 4 }, (_, i) => attemptInstrumentFixture(MODEL_RUN_ROW.id, "workspace-1", i));
      tableData.model_attempt_instrument_custody = records;
      const cited = await withCitedModelRunClaimTiers(client(), [MODEL_RUN_ROW]);
      expect(cited[0].attemptInstrumentCustody).toEqual(records);
      expect(selectCalls.model_attempt_instrument_custody).toEqual([ATTEMPT_INSTRUMENT_PROJECTION, ATTEMPT_INSTRUMENT_PROJECTION]);
      const html = buildReportHtml(packetData(cited));
      expect(html).toContain("Every assessment remains inconclusive");
      for (const record of records) {
        for (const value of Object.values(record)) expect(html).toContain(String(value));
      }
    });

    it("renders a failed attempt read without claiming no evidence exists", async () => {
      tableErrors.model_attempt_instrument_custody = { message: "private backend detail" };
      const cited = await withCitedModelRunClaimTiers(client(), [MODEL_RUN_ROW]);
      expect(cited[0].attemptInstrumentCustodyReadFailed).toBe(true);
      const html = buildReportHtml(packetData(cited));
      expect(html).toContain("Attempt-specific validation evidence could not be read");
      expect(html).not.toContain("No attempt-specific validation evidence is attached");
      expect(html).not.toContain("private backend detail");
    });

    it("renders the tier the REAL loader resolved, not one a fixture described", async () => {
      const cited = await withCitedModelRunClaimTiers(client(), [
        {
          id: MODEL_RUN_ROW.id,
          run_title: MODEL_RUN_ROW.run_title,
          engine_key: MODEL_RUN_ROW.engine_key,
          status: MODEL_RUN_ROW.status,
          result_summary_json: MODEL_RUN_ROW.result_summary_json,
        },
      ]);

      expect(cited[0].claimStatus).toBe("screening_grade");

      const html = buildReportHtml(packetData(cited));
      expect(html).toContain("Claim tier: Screening-grade");
    });

    it("a failed claim-tier read is not rendered as 'not recorded'", async () => {
      tableErrors = { modeling_claim_decisions: { message: "permission denied" } };

      const cited = await withCitedModelRunClaimTiers(client(), [
        {
          id: MODEL_RUN_ROW.id,
          run_title: MODEL_RUN_ROW.run_title,
          engine_key: MODEL_RUN_ROW.engine_key,
          status: MODEL_RUN_ROW.status,
          result_summary_json: MODEL_RUN_ROW.result_summary_json,
        },
      ]);

      expect(cited[0].claimReadFailed).toBe(true);

      const html = buildReportHtml(packetData(cited));
      expect(html).toContain("Claim tier could not be read");
      expect(html).not.toContain("Claim tier not recorded");
      // Operator detail never reaches the packet body.
      expect(html).not.toContain("permission denied");
    });

    it("stays silent about the tier when the packet builder never resolved one", () => {
      // A caller that predates the lookup must not have its packet start
      // asserting "not recorded" about a question it never asked.
      const html = buildReportHtml(
        packetData([
          {
            id: MODEL_RUN_ROW.id,
            run_title: MODEL_RUN_ROW.run_title,
            engine_key: MODEL_RUN_ROW.engine_key,
            status: MODEL_RUN_ROW.status,
            result_summary_json: MODEL_RUN_ROW.result_summary_json,
          },
        ])
      );

      expect(html).toContain(MODEL_RUN_ROW.run_title);
      expect(html).not.toContain("Claim tier");
    });
  });

  /**
   * THE ROUTE THAT ACTUALLY BUILDS THE PACKET MUST ASK FOR THE TIER.
   *
   * Everything above proves `buildReportHtml` renders a tier it is GIVEN, and
   * that `withCitedModelRunClaimTiers` resolves one. Neither proves the packet
   * a planner downloads carries it. For one session it did not: the generate
   * route assembled citations from its own `model_runs` projection at two
   * separate sites and wrapped neither, so
   * `citedModelRunClaimTierLine` was dead code in production while every test
   * above was green. That is the shipped-invisible class, and only a check at
   * the CALL SITE catches it.
   *
   * This is deliberately a source assertion rather than a driven route test:
   * the generate route needs ~40 tables' worth of fixtures to reach the HTML
   * builder. Campaign and manual rows still need the shared lookup. The
   * standard packet now merges manual rows with separately verified guided
   * rows, so its final array is not a third lookup site. Name all three
   * producers and keep both calls covered. This regex inventory does not
   * establish data flow through arbitrary aliases or later reassignments.
   */
  describe("the generate route's own call sites", () => {
    it("keeps campaign and manual citations in the shared lookup and merges verified guided tiers", () => {
      const source = stripSourceComments(readFileSync(
        path.join(process.cwd(), "src", "app", "api", "reports", "[reportId]", "generate", "route.ts"),
        "utf8"
      ));

      const assignments = Array.from(
        source.matchAll(/\bconst\s+(citedModelRuns|manualCitedModelRuns)\s*=\s*([\s\S]*?);/g),
        (match) => ({ name: match[1], initializer: match[2].trim(), offset: match.index })
      );

      // An exact inventory makes a renamed, missing or added producer explicit.
      expect(assignments.map(({ name }) => name), "citation producer inventory changed").toEqual([
        "citedModelRuns", "manualCitedModelRuns", "citedModelRuns",
      ]);
      const [campaign, manual, merged] = assignments;

      expect(campaign.initializer, "campaign citations bypass the shared claim-tier lookup")
        .toMatch(/^await\s+withCitedModelRunClaimTiers\(\s*supabase\s*,\s*campaignRunLinkRows\b/);
      expect(manual.initializer, "manual citations bypass the shared claim-tier lookup")
        .toMatch(/^await\s+withCitedModelRunClaimTiers\(\s*supabase\s*,\s*reportRunLinkRows\b/);
      expect(merged.initializer, "the standard packet drops the wrapped manual citations")
        .toMatch(/^\[\s*\.\.\.manualCitedModelRuns\s*,/);
      expect(merged.initializer, "guided citations must come from the verified selection")
        .toMatch(/\.\.\.\(guidedComparison\?\.payload\.sources\s*\?\?\s*\[\]\)\.map\(\(source\)\s*=>\s*\(\{/);
      expect(merged.initializer, "guided citations must carry their verified decision")
        .toMatch(/claimStatus:\s*source\.decision\.claim_status\b/);
      const guidedVerification = /\bguidedComparison\s*=\s*await\s+verifyGuidedComparisonReport\(/.exec(source);
      expect(guidedVerification?.index ?? Infinity, "guided verification must precede merged citations in source")
        .toBeLessThan(merged.offset);
    });
  });
});
