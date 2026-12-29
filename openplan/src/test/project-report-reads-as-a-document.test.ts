/**
 * A project report is read as a file or on paper, so every link must work
 * outside OpenPlan, nothing may sit behind a closed disclosure, no section may
 * repeat the one above it, and the cover must say when this copy was made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCampaignReportHtml, buildReportHtml, type CampaignReportGenerationData, type ReportGenerationData } from "@/lib/reports/html";
import { buildModelRunResultSummary } from "@/lib/models/run-launch";
import { createDefaultReportSections } from "@/lib/reports/catalog";
import { safetyReportData } from "./fixtures/grants/safety-exports";

const QUESTION = "Where do crossings <fail> on the school route?";

const sections = createDefaultReportSections("analysis_summary").map((section, index) => ({
  id: `s${index}`, section_key: section.sectionKey, title: section.title, enabled: true, sort_order: section.sortOrder, config_json: {},
}));

const engagement = {
  campaign: { id: "campaign-1", title: "Crossing survey", summary: null, status: "active", engagement_type: "map_feedback", share_token: "share-1", updated_at: "2026-11-01T00:00:00.000Z" },
  counts: {
    totalItems: 0, categoryCounts: [], sourceSummaries: [], uncategorizedItems: 0,
    moderationQueue: { readyForHandoffCount: 0, actionableCount: 0 },
    geographyCoverage: { geolocatedShare: 0 }, recentActivity: { count: 0 },
  },
} as unknown as NonNullable<ReportGenerationData["engagement"]>;

function run(metrics: Record<string, unknown> = {}): ReportGenerationData["runs"][number] {
  return {
    id: "run-1", title: "School route run", query_text: QUESTION, summary_text: "Summary.", ai_interpretation: null,
    metrics: { overallScore: 61, accessibilityScore: 62, safetyScore: 63, equityScore: 64, ...metrics }, created_at: "2026-11-02T10:00:00.000Z",
  };
}

function report(overrides: Partial<ReportGenerationData> = {}): Document {
  const data = safetyReportData();
  const html = buildReportHtml({
    ...data, report: { ...data.report, report_type: "analysis_summary" }, generatedAt: "2026-12-01T09:30:00.000Z",
    safetyActionPlan: null, safetyActionPlanSupport: null, sections, runs: [run()],
    engagement, scenarioSetLinks: [{ scenarioSetId: "scenario-1", scenarioSetTitle: "Options", matchedEntries: [], comparisonSummary: { label: "Ready" } } as never],
    ...overrides,
  });
  return new DOMParser().parseFromString(html, "text/html");
}

const text = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const appLinks = (doc: Document) => [...doc.querySelectorAll("a")];

beforeEach(() => {
  for (const name of ["NEXT_PUBLIC_SITE_URL", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL"]) vi.stubEnv(name, "");
});
afterEach(() => vi.unstubAllEnvs());

describe("an analysis summary report", () => {
  it("prints the scores once and the map settings under the map heading", () => {
    const doc = report({ runs: [run({ mapViewState: { tractMetric: "poverty", showTracts: true, showCrashes: false } })] });
    expect(text(doc.querySelector("#key_metrics"))).toContain("63/100");
    const map = text(doc.querySelector("#artifacts_context"));
    expect(map).not.toMatch(/\/100|Withheld/);
    expect(map).toContain("School route run");
    expect(map).toContain("Nov 2, 2026, 10:00 UTC");
    expect(map).toContain("Tract themePoverty");
    expect(map).toContain("Crash layerHidden");
  });

  it("says beside the accessibility score how many tracts it leaves out", () => {
    const note = "2 of 12 census tracts have a withheld commute count and are left out of the accessibility score.";
    const leftOut = report({ runs: [run({ accessibilityTractsLeftOut: 2, tractCount: 12 })] });
    expect(text(leftOut.querySelector("#key_metrics"))).toContain(note);
    expect(text(report().querySelector("#key_metrics"))).not.toContain("left out of");
  });

  it("says the same under a cited model run", () => {
    const cited = (metrics: Record<string, unknown>) => [{
      id: "m1", run_title: "Model run", engine_key: "deterministic_corridor_v1", status: "succeeded",
      result_summary_json: buildModelRunResultSummary({ runId: "run-1", metrics }),
    }];
    const cards = (metrics: Record<string, unknown>) => [
      report({ citedModelRuns: cited(metrics) }).querySelector("#run_summaries"),
      ...["#run_summaries", "#key_metrics"].map((id) => campaignReport(cited(metrics)).querySelector(id)),
    ].map(text);
    const note = "2 of 12 census tracts have a withheld commute count and are left out of the accessibility score.";
    for (const card of cards({ accessibilityScore: 39, accessibilityTractsLeftOut: 2, tractCount: 12 })) {
      expect(card).toContain(`Accessibility 39/100 ${note}`);
    }
    for (const card of cards({ accessibilityScore: 39, tractCount: 12 })) expect(card).not.toContain("left out of");
    // With no score to show, the counts are not printed as if they were results.
    const none = text(report({ citedModelRuns: cited({ accessibilityTractsLeftOut: 12, tractCount: 12 }) }).querySelector("#run_summaries"));
    expect(none).toContain("No KPI summary is recorded for this run. 12 of 12 census tracts have");
  });

  it("says so in one line when no run saved a map view", () => {
    const line = "Attached map and artifact context No map view is saved with the runs in this report.";
    expect(text(report().querySelector("#artifacts_context"))).toBe(line);
    expect(text(report({ runs: [] }).querySelector("#artifacts_context"))).toBe(line);
  });

  it("says why a run has no overall score, and names a missing item in plain words", () => {
    const doc = report({ runs: [run({ overallScore: null, rawScores: { overallScore: 41 },
      scorePresentation: { overall: { eligible: false, value: null, withheldReason: "No transit source answered." } } })] });
    const card = text(doc.querySelector("#run_summaries"));
    expect(card).toContain("Overall score withheld. No transit source answered.");
    expect(card).not.toContain("the overall score, or the reason it was withheld");
    expect(card).toContain("the date transit data was read");
    expect(card).not.toMatch(/metrics\.|41\/100/);
    expect(text(report().querySelector("#run_summaries"))).not.toContain("withheld");
  });

  it("prints the question outside any disclosure", () => {
    const doc = report();
    expect(doc.querySelector("details")).toBeNull();
    expect(text(doc.querySelector("#run_summaries"))).toContain(`Question asked: ${QUESTION}`);
  });

  it("prints when this copy was generated on the cover and in the methods note", () => {
    const doc = report();
    const facts = [...doc.querySelectorAll("header dl > div")].map((fact) => [text(fact.querySelector("dt")), text(fact.querySelector("dd"))]);
    expect(facts).toContainEqual(["Created", "Nov 14, 2026, 17:33 UTC"]);
    expect(facts).toContainEqual(["Generated", "Dec 1, 2026, 09:30 UTC"]);
    expect(text(doc.querySelector("#methods_assumptions"))).toContain("Generated on Dec 1, 2026, 09:30 UTC.");
  });
});

describe("links into OpenPlan", () => {
  const withEngagement = [...sections, { id: "e", section_key: "engagement_summary", title: "Engagement", enabled: true, sort_order: 9, config_json: {} }];

  it("carry the site address, so a saved copy can open them", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://plans.example.gov");
    const links = appLinks(report({ sections: withEngagement }));
    const project = safetyReportData().project.id;
    expect(links.map((link) => link.getAttribute("href"))).toEqual(expect.arrayContaining([
      `https://plans.example.gov/projects/${project}#project-deliverables`,
      `https://plans.example.gov/projects/${project}#project-governance`,
      "https://plans.example.gov/scenarios/scenario-1",
      "https://plans.example.gov/engagement/campaign-1",
      "https://plans.example.gov/engage/share-1",
    ]));
    for (const link of links) expect(link.getAttribute("href")).toMatch(/^https:\/\/plans\.example\.gov\//);
  });

  it("are left out when the site address is unknown", () => {
    const doc = report({ sections: withEngagement });
    expect(appLinks(doc)).toEqual([]);
    expect(doc.querySelectorAll('a[href^="/"]')).toHaveLength(0);
    expect(text(doc.querySelector("#engagement_summary"))).toContain("Crossing survey");
  });
});

function campaignReport(citedModelRuns: unknown[]): Document {
  return new DOMParser().parseFromString(buildCampaignReportHtml({
    report: { ...safetyReportData().report, report_type: "analysis_summary" }, generatedAt: "2026-12-01T09:30:00.000Z",
    workspace: null, engagement, sections: [...sections, { id: "e", section_key: "engagement_summary", title: "Engagement", enabled: true, sort_order: 9, config_json: {} }],
    citedModelRuns,
  } as CampaignReportGenerationData), "text/html");
}

it("holds a campaign report to the same rules", () => {
  const doc = campaignReport([{ id: "m1", run_title: "Model run", engine_key: "aequilibrae", status: "succeeded", result_summary_json: { vmt: 1200 } }]);
  expect(text(doc.querySelector("#key_metrics"))).toContain("Model run");
  // A campaign report cites model runs, which save no map, so the map section is left out.
  expect(doc.querySelector("#artifacts_context")).toBeNull();
  expect(doc.querySelectorAll('a[href^="/"]')).toHaveLength(0);
  expect(text(doc.querySelector("header"))).toContain("GeneratedDec 1, 2026, 09:30 UTC");
});
