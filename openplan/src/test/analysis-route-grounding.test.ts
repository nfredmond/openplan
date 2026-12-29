import { plainRunText } from "@/lib/analysis/run-summary-presentation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  OSM_STOP_INVENTORY_METHOD,
  gtfsServiceLevelMethod,
} from "@/lib/data-sources/transit/method";
import {
  CORRIDOR_DECISION_USE_STATUS,
  resolveDecisionUseDisclosure,
} from "@/lib/analysis/decision-use";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

/** Raw model draft as generateGrantInterpretation returns it: prose WITH
 * [fact:N] provenance tokens plus faithfulness-belt drop disclosures. */
const RAW_AI_TEXT =
  "The corridor has 5000 residents. [fact:m_population] It supports 1000 jobs. [fact:m_jobs]";

const INTERPRETATION_RESULT = {
  text: RAW_AI_TEXT,
  source: "ai" as const,
  model: "claude-haiku-4-5-20251001",
  inputTokens: 500,
  outputTokens: 200,
  totalTokens: 700,
  estimatedCostUsd: 0.0015,
  fallbackReason: null,
  droppedSentenceCount: 2,
  droppedSentenceIssues: [
    "missing_citation: Uncited filler.",
    "unfaithful_citation: Bad figure.",
  ],
};

const CENSUS_FIXTURE = {
  tracts: [],
  totalPopulation: 5000,
  totalCommuters: 2100,
  medianIncomeWeighted: 62000,
  pctMinority: 41.2,
  pctBelowPoverty: 14.3,
  pctTransit: 3.1,
  pctWalk: 2.4,
  pctBike: 1.1,
  pctWfh: 8.6,
  pctZeroVehicle: 6.2,
  clip: { status: "clipped" as const, corridorTracts: 3, countyTracts: 12, counties: 1 },
  // Every ACS universe answered — this fixture is a fully-measured corridor, so
  // the route narrates its figures rather than reporting them as not measured.
  measured: {
    tracts: true,
    population: true,
    commuteMode: true,
    vehicleAccess: true,
    income: true,
  },
};

/** One tract whose commute counts give the fixture's shares: 3.1% transit, 2.4% walk, 1.1% bike, 8.6% remote. */
const COMMUTE_TRACT = { totalCommuters: 1000, transitCommuters: 31, walkCommuters: 24, bikeCommuters: 11, wfhCommuters: 86 };

const LODES_FIXTURE = {
  totalJobs: 1000,
  jobsPerResident: 0.2,
  source: "acs-estimate",
};

const TRANSIT_FIXTURE = {
  observed: true,
  totalStops: 12,
  stopsPerSqMile: 4.5,
  busStops: 11,
  railStations: 1,
  ferryStops: 0,
  accessTier: "moderate",
  source: "osm-overpass",
  frequentServiceShare: null,
  frequentServiceStops: null,
  frequentServiceHeadwayMinutes: null,
  truncated: false,
  method: OSM_STOP_INVENTORY_METHOD,
  contributingSources: [],
  caveats: [],
  narrativeLine: "**Transit Access:** 12 stops (4.5/sq mi). Access tier: moderate.",
  sourceSnapshot: { source: "osm-overpass", observed: true, method: OSM_STOP_INVENTORY_METHOD },
};

/**
 * The same corridor, screened against the workspace's own ingested feed.
 *
 * The figures differ from `TRANSIT_FIXTURE` because the MEASUREMENT differs, and
 * the assertions below are about what the run records so a reader can see that.
 */
const GTFS_TRANSIT_FIXTURE = {
  ...TRANSIT_FIXTURE,
  totalStops: 7,
  stopsPerSqMile: 2.6,
  busStops: null,
  railStations: null,
  ferryStops: null,
  source: "gtfs-feed",
  frequentServiceShare: 0.25,
  frequentServiceStops: 2,
  frequentServiceHeadwayMinutes: 15,
  method: gtfsServiceLevelMethod(true),
  contributingSources: [{ id: "feed-1", label: "Regional Transit", serviceEndDate: "2025-04-05" }],
  caveats: ["These are trip counts derived from a published schedule for one service day."],
  narrativeLine: "**Transit Access:** 7 stops (2.6/sq mi). Access tier: medium.",
  sourceSnapshot: {
    source: "gtfs-feed",
    observed: true,
    method: gtfsServiceLevelMethod(true),
    caveats: ["These are trip counts derived from a published schedule for one service day."],
  },
};

// source deliberately NOT "switrs-local" so the crash-point overlay fetch is skipped.
const CRASHES_FIXTURE = {
  source: "fars-api",
  yearsQueried: [2021, 2022],
  totalFatalCrashes: 3,
  totalFatalities: 3,
  pedestrianFatalities: 1,
  bicyclistFatalities: 0,
  severeInjuryCrashes: 5,
  totalInjuryCrashes: 20,
  crashesPerSquareMile: 1.7,
};

const EQUITY_FIXTURE = {
  disadvantagedTracts: 1,
  totalTracts: 2,
  pctDisadvantaged: 50,
  proxyDisadvantagedFlag: true,
  federalJustice40: {
    status: "disadvantaged" as const,
    source: "cejst-national",
    datasetLabel: "CEJST v1.0 (2022-11-22), discontinued-program snapshot",
    version: "1.0",
    vintage: "2010",
    coverage: { totalTracts: 2, determinedTracts: 2, undeterminedTracts: 0, disadvantagedTracts: 1 },
  },
  source: "proxy-census",
  title6Flags: [],
  lowIncomeTracts: 1,
  highPovertyTracts: 0,
  highMinorityTracts: 1,
  lowVehicleAccessTracts: 0,
  highTransitDependencyTracts: 0,
  burdenedLowIncomeTracts: 0,
};

const SCORES_FIXTURE = {
  accessibilityScore: 61,
  safetyScore: 72,
  equityScore: 55,
  overallScore: 63,
  confidence: 0.8,
  dataQuality: { censusTractsFound: false },
};

const WALK_BIKE_FIXTURE = {
  tier: "moderate",
  scoreBoost: 0,
  rationale: "Baseline walk/bike access classification for the test fixture.",
};

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const authGetUserMock = vi.fn();

const membershipMaybeSingleMock = vi.fn();
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqWorkspaceMock = vi.fn(() => ({ eq: membershipEqUserMock }));
const membershipSelectMock = vi.fn(() => ({ eq: membershipEqWorkspaceMock }));

const runsInsertMock = vi.fn();

const userFromMock = vi.fn((table: string) => {
  if (table === "workspace_members") {
    return { select: membershipSelectMock };
  }
  throw new Error(`Unexpected user-client table: ${table}`);
});

const serviceFromMock = vi.fn((table: string) => {
  if (table === "runs") {
    return { insert: runsInsertMock };
  }
  throw new Error(`Unexpected service-client table: ${table}`);
});

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const checkMonthlyRunQuotaMock = vi.fn();
const generateGrantInterpretationMock = vi.fn();
const fetchCensusForCorridorMock = vi.fn();
const bboxFromGeojsonMock = vi.fn();
const fetchTractOverlayFeaturesMock = vi.fn();
const fetchLODESForCorridorMock = vi.fn();
const fetchCrashesForStudyAreaMock = vi.fn();
const fetchCrashPointFeaturesForBboxMock = vi.fn();
const fetchTransitAccessForBboxMock = vi.fn();
const screenEquityMock = vi.fn();
const computeCorridorScoresMock = vi.fn();
const classifyWalkBikeAccessMock = vi.fn();
const buildAnalysisCostThresholdWarningMock = vi.fn();
const validateCorridorGeometryMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: (...args: unknown[]) => createServiceRoleClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => mockAudit,
}));

// The AI usage meter the interpretation is counted against.
const reserveAiUsageMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/runtime/ai-rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/runtime/ai-rate-limit")>()),
  reserveAiUsage: (...args: unknown[]) => reserveAiUsageMock(...args),
}));

vi.mock("@/lib/ai/interpret", () => ({
  generateGrantInterpretation: (...args: unknown[]) => generateGrantInterpretationMock(...args),
}));

// Only the two NETWORK functions are stubbed. `censusReportedFigures` and
// `censusUniverseUnavailableNote` are pure and stay REAL, because they are the
// measured/not-measured boundary this route now narrates through — doubling them
// would make every assertion below a statement about the double.
vi.mock("@/lib/data-sources/census", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data-sources/census")>()),
  fetchCensusForCorridor: (...args: unknown[]) => fetchCensusForCorridorMock(...args),
  bboxFromGeojson: (...args: unknown[]) => bboxFromGeojsonMock(...args),
}));

vi.mock("@/lib/data-sources/census-geometry", () => ({
  fetchTractOverlayFeatures: (...args: unknown[]) => fetchTractOverlayFeaturesMock(...args),
}));

vi.mock("@/lib/data-sources/lodes", () => ({
  fetchLODESForCorridor: (...args: unknown[]) => fetchLODESForCorridorMock(...args),
}));

vi.mock("@/lib/data-sources/crashes", () => ({
  fetchCrashesForStudyArea: (...args: unknown[]) => fetchCrashesForStudyAreaMock(...args),
  fetchCrashPointFeaturesForBbox: (...args: unknown[]) =>
    fetchCrashPointFeaturesForBboxMock(...args),
}));

vi.mock("@/lib/data-sources/transit", () => ({
  fetchTransitAccessForBbox: (...args: unknown[]) => fetchTransitAccessForBboxMock(...args),
}));

vi.mock("@/lib/data-sources/equity", () => ({
  screenEquity: (...args: unknown[]) => screenEquityMock(...args),
}));

vi.mock("@/lib/data-sources/scoring", () => ({
  computeCorridorScores: (...args: unknown[]) => computeCorridorScoresMock(...args),
}));

vi.mock("@/lib/accessibility/isochrone", () => ({
  classifyWalkBikeAccess: (...args: unknown[]) => classifyWalkBikeAccessMock(...args),
}));

vi.mock("@/lib/ai/cost-threshold", () => ({
  buildAnalysisCostThresholdWarning: (...args: unknown[]) =>
    buildAnalysisCostThresholdWarningMock(...args),
}));

// The boundary resolver is the only network call the crash-state step makes.
const resolvePlaceBoundaryMock = vi.fn();
vi.mock("@/lib/geographies/place-resolver", () => ({
  resolvePlaceBoundary: (...args: unknown[]) => resolvePlaceBoundaryMock(...args),
}));

vi.mock("@/lib/geo/corridor-geometry", () => ({
  validateCorridorGeometry: (...args: unknown[]) => validateCorridorGeometryMock(...args),
}));

// Kept real (pure): @/lib/billing/subscription, @/lib/auth/role-matrix,
// @/lib/grants/narrative-grounding (stripFactCitationTokens), @/lib/http/body-limit.

import { POST as postAnalysis } from "@/app/api/analysis/route";

function analysisRequest(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/analysis", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const VALID_BODY = {
  workspaceId: WORKSPACE_ID,
  queryText: "Test corridor",
  corridorGeojson: {
    type: "Polygon",
    coordinates: [
      [
        [-121.5, 39.1],
        [-121.4, 39.1],
        [-121.4, 39.2],
        [-121.5, 39.1],
      ],
    ],
  },
};

describe("/api/analysis grounding provenance contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: userFromMock,
    });
    createServiceRoleClientMock.mockReturnValue({ from: serviceFromMock });

    membershipMaybeSingleMock.mockResolvedValue({
      data: {
        workspace_id: WORKSPACE_ID,
        role: "owner",
        workspaces: {
          plan: "pro",
          subscription_plan: "pro",
          subscription_status: "active",
        },
      },
      error: null,
    });

    checkMonthlyRunQuotaMock.mockResolvedValue({
      ok: true,
      plan: "pro",
      monthlyLimit: null,
      usedRuns: 0,
      remaining: null,
      unlimited: true,
    });
    runsInsertMock.mockResolvedValue({ error: null });

    validateCorridorGeometryMock.mockReturnValue({ ok: true });
    bboxFromGeojsonMock.mockReturnValue([-121.5, 39.1, -121.4, 39.2]);
    fetchCensusForCorridorMock.mockResolvedValue(CENSUS_FIXTURE);
    fetchTractOverlayFeaturesMock.mockResolvedValue([]);
    fetchLODESForCorridorMock.mockResolvedValue(LODES_FIXTURE);
    fetchCrashesForStudyAreaMock.mockResolvedValue(CRASHES_FIXTURE);
    fetchCrashPointFeaturesForBboxMock.mockResolvedValue([]);
    fetchTransitAccessForBboxMock.mockResolvedValue(TRANSIT_FIXTURE);
    screenEquityMock.mockReturnValue(EQUITY_FIXTURE);
    computeCorridorScoresMock.mockReturnValue(SCORES_FIXTURE);
    classifyWalkBikeAccessMock.mockReturnValue(WALK_BIKE_FIXTURE);
    buildAnalysisCostThresholdWarningMock.mockReturnValue(null);
    generateGrantInterpretationMock.mockResolvedValue(INTERPRETATION_RESULT);
  });

  it("counts the interpretation against the workspace's staff AI allowance, tagged with this run", async () => {
    reserveAiUsageMock.mockResolvedValue({ allowed: true, count: 0, retryAfterSeconds: 0 });
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { runId: string };

    const options = generateGrantInterpretationMock.mock.calls[0][2] as { reserveUsage: () => Promise<unknown> };
    expect(reserveAiUsageMock).not.toHaveBeenCalled();
    await options.reserveUsage();
    expect(reserveAiUsageMock).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      bucketKey: "grant_narrative_draft",
      eventKey: "corridor_interpretation",
      sourceRoute: "/api/analysis",
      metadataJson: { runId: payload.runId },
    });
  });

  it("withholds ACS employment estimates and walk/bike tiers when their inputs are absent", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE,
      totalPopulation: 0, totalCommuters: 0, pctWalk: 0, pctBike: 0, pctZeroVehicle: 0,
      measured: { tracts: false, population: false, commuteMode: false, vehicleAccess: false, income: false },
    });
    fetchLODESForCorridorMock.mockResolvedValue({ ...LODES_FIXTURE, totalJobs: 0, jobsPerResident: 0 });
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);
    const { metrics } = await response.json();
    expect(metrics.totalJobs).toBeNull();
    expect(metrics.jobsPerResident).toBeNull();
    expect(metrics.walkBikeAccessTier).toBeNull();
    expect(metrics.walkBikeAccessScoreBoost).toBeNull();
    expect(classifyWalkBikeAccessMock).not.toHaveBeenCalled();
    const stored = runsInsertMock.mock.calls[0][0];
    expect(stored.metrics).toEqual(metrics);
    expect(stored.summary_text).toContain("Employment: Not measured.");
    expect(stored.summary_text).toContain("Walk/Bike Access (baseline): Not measured.");
    expect(stored.summary_text).not.toContain("0 jobs");
    expect(stored.summary_text).not.toContain("Tier low");
  });

  it.each(["commuteMode", "vehicleAccess"] as const)("withholds a walk/bike tier when only %s is missing", async (universe) => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE,
      tracts: [universe === "commuteMode" ? { totalCommuters: 0 } : COMMUTE_TRACT],
      measured: { ...CENSUS_FIXTURE.measured, [universe]: false },
    });
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);
    expect((await response.json()).metrics.walkBikeAccessTier).toBeNull();
    expect(classifyWalkBikeAccessMock).not.toHaveBeenCalled();
  });

  it("keeps real employment counts but withholds a ratio without population", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE,
      totalPopulation: 0, measured: { ...CENSUS_FIXTURE.measured, population: false },
    });
    fetchLODESForCorridorMock.mockResolvedValue({ ...LODES_FIXTURE, source: "lodes-wac" });
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);
    const { metrics } = await response.json();
    expect(metrics.totalJobs).toBe(1000);
    expect(metrics.jobsPerResident).toBeNull();
    expect(runsInsertMock.mock.calls[0][0].summary_text).toContain("Jobs per resident not measured.");
  });

  it("retains measured zero employment and observed zero proxy inputs", async () => {
    fetchLODESForCorridorMock.mockResolvedValue({ ...LODES_FIXTURE, totalJobs: 0, jobsPerResident: 0 });
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, pctWalk: 0, pctBike: 0, pctZeroVehicle: 0,
      tracts: [{ ...COMMUTE_TRACT, walkCommuters: 0, bikeCommuters: 0 }],
    });
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);
    const { metrics } = await response.json();
    expect(metrics.totalJobs).toBe(0);
    expect(metrics.jobsPerResident).toBe(0);
    expect(metrics.walkBikeAccessTier).toBe(WALK_BIKE_FIXTURE.tier);
    expect(classifyWalkBikeAccessMock).toHaveBeenCalledWith(expect.objectContaining({ pctWalk: 0, pctBike: 0, pctZeroVehicle: 0 }));
  });

  it("saves a long question whole, under a title that ends on a whole word", async () => {
    const queryText = "Where do people walking to the middle school cross the highway without a signal?";
    const response = await postAnalysis(analysisRequest({ ...VALID_BODY, queryText }));

    expect(response.status).toBe(200);
    expect(runsInsertMock.mock.calls[0][0]).toMatchObject({
      query_text: queryText,
      title: "Where do people walking to the middle school cross the...",
    });
  });

  it("stores the raw [fact:N] narrative, responds stripped, and discloses dropped sentences", async () => {
    const response = await postAnalysis(analysisRequest(VALID_BODY));

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      runId: string;
      metrics: {
        aiInterpretationSource: string;
        dataQuality: Record<string, unknown>;
      };
      aiInterpretation: string;
      aiInterpretationSource: string;
    };

    // --- Store raw: the persisted run keeps the [fact:N] provenance tokens ---
    expect(runsInsertMock).toHaveBeenCalledTimes(1);
    const insertPayload = runsInsertMock.mock.calls[0][0] as {
      id: string;
      workspace_id: string;
      ai_interpretation: string;
      metrics: {
        aiInterpretationSource: string;
        dataQuality: Record<string, unknown>;
      };
    };
    expect(insertPayload.workspace_id).toBe(WORKSPACE_ID);
    expect(insertPayload.ai_interpretation).toBe(RAW_AI_TEXT);
    expect(insertPayload.ai_interpretation).toContain("[fact:m_population]");
    expect(insertPayload.ai_interpretation).toContain("[fact:m_jobs]");

    // --- Respond stripped: display path is token-free but keeps the prose ---
    expect(payload.aiInterpretation).not.toContain("[fact:");
    expect(payload.aiInterpretation).toContain("5000 residents");
    expect(payload.aiInterpretation).toContain("1000 jobs");
    expect(payload.aiInterpretationSource).toBe("ai");

    // --- Provenance disclosure: dropped-sentence count in both metrics copies ---
    expect(insertPayload.metrics.dataQuality.aiInterpretationDroppedSentences).toBe(2);
    expect(insertPayload.metrics.aiInterpretationSource).toBe("ai");
    expect(payload.metrics.dataQuality.aiInterpretationDroppedSentences).toBe(2);
    expect(payload.metrics.aiInterpretationSource).toBe("ai");

    // Stored and responded metrics carry the same disclosure (same object).
    expect(payload.metrics.dataQuality).toEqual(insertPayload.metrics.dataQuality);

    // --- Audit trail: the drop is surfaced as a warn event ---
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "analysis_ai_sentences_dropped",
      expect.objectContaining({
        runId: payload.runId,
        workspaceId: WORKSPACE_ID,
        droppedSentenceCount: 2,
        issues: [
          "missing_citation: Uncited filler.",
          "unfaithful_citation: Bad figure.",
        ],
      })
    );
    // No fallback warn: the interpretation came from the AI path.
    expect(mockAudit.warn).not.toHaveBeenCalledWith(
      "analysis_ai_fallback",
      expect.anything()
    );
  });
});

/**
 * THE RUN RECORDS HOW ITS TRANSIT FIGURES WERE MEASURED — disclosure site (a).
 *
 * A workspace that ingests its agency's feed can watch this corridor's
 * accessibility score fall by up to nine points with nothing about the corridor
 * having changed. The only thing that makes that legible after the fact is that
 * the run wrote down which measurement produced its number, so this asserts on
 * the PERSISTED payload rather than on the response.
 */
describe("/api/analysis records the transit measurement on the run", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: userFromMock });
    createServiceRoleClientMock.mockReturnValue({ from: serviceFromMock });
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "owner", workspaces: {} },
      error: null,
    });
    runsInsertMock.mockResolvedValue({ error: null });
    validateCorridorGeometryMock.mockReturnValue({ ok: true });
    bboxFromGeojsonMock.mockReturnValue({ minLon: -121.5, minLat: 39.1, maxLon: -121.4, maxLat: 39.2 });
    fetchCensusForCorridorMock.mockResolvedValue(CENSUS_FIXTURE);
    fetchTractOverlayFeaturesMock.mockResolvedValue([]);
    fetchLODESForCorridorMock.mockResolvedValue(LODES_FIXTURE);
    fetchCrashesForStudyAreaMock.mockResolvedValue(CRASHES_FIXTURE);
    fetchCrashPointFeaturesForBboxMock.mockResolvedValue([]);
    screenEquityMock.mockReturnValue(EQUITY_FIXTURE);
    computeCorridorScoresMock.mockReturnValue(SCORES_FIXTURE);
    classifyWalkBikeAccessMock.mockReturnValue(WALK_BIKE_FIXTURE);
    buildAnalysisCostThresholdWarningMock.mockReturnValue(null);
    generateGrantInterpretationMock.mockResolvedValue(INTERPRETATION_RESULT);
  });

  async function persistedMetrics(transitFixture: unknown): Promise<Record<string, unknown>> {
    fetchTransitAccessForBboxMock.mockResolvedValue(transitFixture);
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);
    return (runsInsertMock.mock.calls[0][0] as { metrics: Record<string, unknown> }).metrics;
  }

  it("keeps the original interpretation for audit when it claims a withheld figure", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [{}],
      measured: { ...CENSUS_FIXTURE.measured, walkCommute: false },
    });
    generateGrantInterpretationMock.mockResolvedValue({ ...INTERPRETATION_RESULT, text: "0% walk. [fact:m_pctWalk]" });
    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(runsInsertMock.mock.calls[0][0].ai_interpretation).toBe("0% walk. [fact:m_pctWalk]");
    expect((await response.json()).aiInterpretation).toBeUndefined();
  });

  it("keeps the summary for a measured zero exactly as written", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [{}],
      pctTransit: 0, pctWalk: 0, pctBike: 0, pctWfh: 0,
    });
    await persistedMetrics(TRANSIT_FIXTURE);
    expect(runsInsertMock.mock.calls[0][0].summary_text).toContain("Commute Mode Share: 0% transit, 0% walk, 0% bike, 0% remote.");
  });

  it("saves only the commute shares read and never infers a walk/bike tier from a missing mode", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, pctBike: 0,
      tracts: [{ ...COMMUTE_TRACT, bikeCommuters: 0, overlayAvailability: { transitCommutePct: false, walkCommutePct: false, bikeCommutePct: true, wfhCommutePct: false } }],
      measured: { ...CENSUS_FIXTURE.measured, transitCommute: false, walkCommute: false, bikeCommute: true, wfhCommute: false },
    });
    const metrics = await persistedMetrics(TRANSIT_FIXTURE);
    expect(metrics).toMatchObject({ pctTransit: null, pctWalk: null, pctBike: 0, pctWfh: null, walkBikeAccessTier: null, highTransitDependencyTracts: null });
    expect(classifyWalkBikeAccessMock).not.toHaveBeenCalled();
    expect(runsInsertMock.mock.calls[0][0].summary_text).toContain("transit not measured, walk not measured, 0% bike, remote not measured.");
  });

  it.each([false, true])("uses a zero bike share for accessibility only when reported (%s)", async (bikeCommute) => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, pctBike: 0,
      tracts: [{ ...COMMUTE_TRACT, bikeCommuters: 0, overlayAvailability: { bikeCommutePct: bikeCommute } }],
      measured: { ...CENSUS_FIXTURE.measured, bikeCommute },
    });
    computeCorridorScoresMock.mockReturnValue({ ...SCORES_FIXTURE, dataQuality: {
      censusAvailable: true, transitDataAvailable: true, crashDataAvailable: true, crashDataComplete: true,
    } });
    expect(await persistedMetrics(TRANSIT_FIXTURE)).toMatchObject({
      accessibilityScore: bikeCommute ? SCORES_FIXTURE.accessibilityScore : null,
      overallScore: bikeCommute ? SCORES_FIXTURE.overallScore : null,
      equityScore: SCORES_FIXTURE.equityScore,
    });
  });

  it("combines commute shares from the same tracts and says how many it left out", async () => {
    const walkers = { ...COMMUTE_TRACT, walkCommuters: 600, bikeCommuters: 0, overlayAvailability: { transitCommutePct: false } };
    const riders = { ...COMMUTE_TRACT, transitCommuters: 600, bikeCommuters: 0, overlayAvailability: { walkCommutePct: false } };
    computeCorridorScoresMock.mockReturnValue({ ...SCORES_FIXTURE, dataQuality: {
      censusAvailable: true, transitDataAvailable: true, crashDataAvailable: true, crashDataComplete: true,
    } });

    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, pctTransit: 60, pctWalk: 60, pctBike: 0, tracts: [walkers, riders] });
    const none = await persistedMetrics(TRANSIT_FIXTURE);
    // Each share stands alone; the score that would add them to 120% is withheld.
    expect(none).toMatchObject({ pctTransit: 60, pctWalk: 60, accessibilityScore: null, overallScore: null, accessibilityTractsLeftOut: 2 });
    // The walk/bike rating needs no transit count, so it keeps the first tract.
    expect(classifyWalkBikeAccessMock).toHaveBeenLastCalledWith(expect.objectContaining({ pctWalk: 60, pctBike: 0 }));
    expect(none.walkBikeAccessRationale).toBe(
      `${WALK_BIKE_FIXTURE.rationale} 1 of 2 census tracts has a withheld commute count and is left out of the walk/bike rating.`
    );

    runsInsertMock.mockClear();
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [walkers, riders, COMMUTE_TRACT] });
    const some = await persistedMetrics(TRANSIT_FIXTURE);
    expect(some).toMatchObject({ accessibilityScore: SCORES_FIXTURE.accessibilityScore, accessibilityTractsLeftOut: 2 });
    expect(runsInsertMock.mock.calls[0][0].summary_text).toContain(
      "2 of 3 census tracts have a withheld commute count and are left out of the accessibility score."
    );

    runsInsertMock.mockClear();
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [COMMUTE_TRACT] });
    const all = await persistedMetrics(TRANSIT_FIXTURE);
    expect(all).not.toHaveProperty("accessibilityTractsLeftOut");
    expect(all.walkBikeAccessRationale).toBe(WALK_BIKE_FIXTURE.rationale);
    expect(runsInsertMock.mock.calls[0][0].summary_text).not.toContain("left out of");
  });

  it("keeps every score where nobody lives, commutes or keeps house", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [{ withheldShares: [] }],
      measured: { ...CENSUS_FIXTURE.measured, commuteMode: false, transitCommute: false, walkCommute: false, bikeCommute: false, vehicleAccess: false },
    });
    computeCorridorScoresMock.mockReturnValue({ ...SCORES_FIXTURE, dataQuality: {
      censusAvailable: true, transitDataAvailable: true, crashDataAvailable: true, crashDataComplete: true,
    } });
    screenEquityMock.mockReturnValue({ ...EQUITY_FIXTURE, unjudgedTracts: 0, scoreUnjudgedTracts: 0 });
    expect(await persistedMetrics(TRANSIT_FIXTURE)).toMatchObject({
      accessibilityScore: SCORES_FIXTURE.accessibilityScore, equityScore: SCORES_FIXTURE.equityScore, overallScore: SCORES_FIXTURE.overallScore,
    });
  });

  it("saves unknown flags with the count and withholds the affected percentage and scores", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [{}, {}] });
    screenEquityMock.mockReturnValue({ ...EQUITY_FIXTURE, pctDisadvantaged: null, unjudgedTracts: 1, scoreUnjudgedTracts: 1 });
    computeCorridorScoresMock.mockReturnValue({ ...SCORES_FIXTURE, dataQuality: {
      censusAvailable: true, transitDataAvailable: true, crashDataAvailable: true, crashDataComplete: true,
    } });
    expect(await persistedMetrics(TRANSIT_FIXTURE)).toMatchObject({
      disadvantagedTracts: 1, proxyUnjudgedTracts: 1, pctDisadvantaged: null, equityScore: null, overallScore: null,
    });
    const summary = runsInsertMock.mock.calls[0][0].summary_text;
    expect(summary).toContain("1 of 2 tracts flagged, 1 could not be judged");
    expect(summary).toContain("Equity: withheld");
  });

  it("does not claim zero flags when a required table was missing", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [{}], measured: { ...CENSUS_FIXTURE.measured, race: false } });
    screenEquityMock.mockReturnValue({ ...EQUITY_FIXTURE, totalTracts: 1, disadvantagedTracts: 0, unjudgedTracts: 1 });
    expect((await persistedMetrics(TRANSIT_FIXTURE)).disadvantagedTracts).toBeNull();
    expect(runsInsertMock.mock.calls[0][0].summary_text).toContain("Equity (proxy screening): Not measured.");
  });

  it("saves the missing median count alongside the low-income count", async () => {
    screenEquityMock.mockReturnValue({ ...EQUITY_FIXTURE, tractsWithoutReportedMedian: 2 });
    fetchCensusForCorridorMock.mockResolvedValue({ ...CENSUS_FIXTURE, tracts: [{}, {}, {}] });
    expect(await persistedMetrics(TRANSIT_FIXTURE)).toMatchObject({
      tractCount: 3, lowIncomeTracts: 1, tractsWithoutReportedMedian: 2,
    });
  });

  it("keeps capped crash severity counts out of the AI fact list and score", async () => {
    fetchTransitAccessForBboxMock.mockResolvedValue(TRANSIT_FIXTURE);
    fetchCrashesForStudyAreaMock.mockResolvedValue({
      ...CRASHES_FIXTURE,
      observed: true,
      truncated: true,
      reportedTotal: 5432,
      mappedTotal: 5432,
      totalFatalCrashes: 71,
      totalFatalities: 77,
      totalInjuryCrashes: 1603,
      sourceSnapshot: { source: "ccrs-ca", truncated: true },
      narrativeLine:
        "**Safety (2022, 2023, 2024, 2025, CCRS):** 5,432 crashes matched the study area, but the record extract reached OpenPlan's analysis cap. Severity totals, crash density, and the safety score are withheld because the extract is incomplete.",
    });
    computeCorridorScoresMock.mockReturnValue({
      ...SCORES_FIXTURE,
      safetyScore: null,
      dataQuality: {
        censusAvailable: true,
        crashDataAvailable: true,
        crashDataComplete: false,
        transitDataAvailable: true,
        lodesSource: "acs-estimate",
        equitySource: "proxy-census",
      },
    });

    const response = await postAnalysis(analysisRequest(VALID_BODY));
    expect(response.status).toBe(200);

    const [metrics, summary] = generateGrantInterpretationMock.mock.calls[0] as [
      Record<string, unknown>,
      string,
    ];
    expect(metrics.totalFatalCrashes).toBeNull();
    expect(metrics.totalFatalities).toBeNull();
    expect(metrics.totalInjuryCrashes).toBeNull();
    expect(metrics.crashesPerSquareMile).toBeNull();
    expect(metrics.crashReportedTotal).toBe(5432);
    expect(metrics.safetyScore).toBeNull();
    expect((metrics.dataQuality as Record<string, unknown>).crashDataComplete).toBe(false);
    expect(summary).toContain("5,432 crashes matched");
    expect(summary).toContain("safety score are withheld");
    expect(summary).not.toContain("1,603");
    expect(summary).not.toContain("71 fatal");
  });

  it("hands the transit registry the workspace, which is the tenant boundary", async () => {
    await persistedMetrics(GTFS_TRANSIT_FIXTURE);

    // `gtfs_feeds.workspace_id IS NULL` is a PUBLIC PRELOADED feed shared by
    // every tenant. Without this argument the corridor could be scored off a
    // stranger's transit agency, on a scorecard, with nothing saying so.
    expect(fetchTransitAccessForBboxMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workspaceId: WORKSPACE_ID, client: expect.anything() })
    );
  });

  it("hands the transit registry the corridor's own outline", async () => {
    await persistedMetrics(TRANSIT_FIXTURE);

    // Without it the stops are counted in the rectangle around the corridor.
    expect(fetchTransitAccessForBboxMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ boundary: VALID_BODY.corridorGeojson })
    );
  });

  /**
   * A road-width corridor is counted by the tracts it touches. The run says so
   * in its summary and on its census snapshot, and does not carry the county
   * warning, which would be untrue.
   */
  it("says the figures cover the tracts a narrow corridor touches", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({
      ...CENSUS_FIXTURE,
      clip: { status: "touching_tracts" as const, corridorTracts: 4, countyTracts: 12, counties: 1 },
    });
    const metrics = await persistedMetrics(TRANSIT_FIXTURE);
    const summary = (runsInsertMock.mock.calls[0][0] as { summary_text: string }).summary_text;
    const census = (metrics.sourceSnapshots as Record<string, unknown>).census as Record<string, unknown>;

    const sentence =
      "Figures cover every census tract this corridor touches. Tracts are counted whole, so this is more people than live inside the corridor.";
    expect(summary).toContain(`\n${sentence}`);
    expect(summary).not.toContain("County-scale demographics");
    expect(census.clipStatus).toBe("touching_tracts");
    expect(census.clipScale).toBe("touching_tracts");
    expect(census.corridorTracts).toBe(4);
    expect(census.note).toBe(sentence);
  });

  it("keeps the county warning, and not the touching sentence, when both lookups failed", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({
      ...CENSUS_FIXTURE,
      clip: { status: "unclipped_county_fallback" as const, corridorTracts: 0, countyTracts: 12, counties: 1 },
    });
    const metrics = await persistedMetrics(TRANSIT_FIXTURE);
    const summary = (runsInsertMock.mock.calls[0][0] as { summary_text: string }).summary_text;
    const census = (metrics.sourceSnapshots as Record<string, unknown>).census as Record<string, unknown>;

    expect(summary).toContain("County-scale demographics, not corridor-scale.");
    expect(summary).not.toContain("every census tract this corridor touches");
    expect(census.clipScale).toBe("county");
    expect(String(census.note)).toContain("whole overlapping county set (12 tracts across 1 county)");
  });

  it("says a county's census read did not finish, in the summary and on the snapshot", async () => {
    fetchCensusForCorridorMock.mockResolvedValue({
      ...CENSUS_FIXTURE,
      totalPopulation: 0,
      clip: { status: "empty" as const, corridorTracts: 0, countyTracts: 0, counties: 2, countiesNotRead: 1 },
      measured: { tracts: false, population: false, commuteMode: false, vehicleAccess: false, income: false },
    });
    const metrics = await persistedMetrics(TRANSIT_FIXTURE);
    const summary = (runsInsertMock.mock.calls[0][0] as { summary_text: string }).summary_text;
    const census = (metrics.sourceSnapshots as Record<string, unknown>).census as Record<string, unknown>;

    const sentence =
      "The census read did not finish for 1 of 2 counties here, so census figures are withheld. Try again.";
    expect(metrics.tractsWithoutReportedMedian).toBeNull();
    expect(summary).toContain(`Demographics: Not measured. ${sentence}`);
    expect(summary).toContain("population: not measured");
    expect(census.note).toBe(sentence);
  });

  it("keeps the corridor scale and neither notice for a corridor with center points inside", async () => {
    const metrics = await persistedMetrics(TRANSIT_FIXTURE);
    const summary = (runsInsertMock.mock.calls[0][0] as { summary_text: string }).summary_text;
    const census = (metrics.sourceSnapshots as Record<string, unknown>).census as Record<string, unknown>;

    expect(census.clipScale).toBe("corridor");
    expect(summary).not.toContain("County-scale demographics");
    expect(summary).not.toContain("every census tract this corridor touches");
  });

  it("stores the transit lane's own snapshot, method and all", async () => {
    const metrics = await persistedMetrics(GTFS_TRANSIT_FIXTURE);
    const snapshot = (metrics.sourceSnapshots as Record<string, unknown>).transit as Record<string, unknown>;

    // Written verbatim from the summary, so a run stored today can still say how
    // it was measured after the labels have been rewritten twice.
    expect(snapshot).toEqual(GTFS_TRANSIT_FIXTURE.sourceSnapshot);
    expect((snapshot.method as { id: string }).id).toBe("gtfs-service-levels");
    expect(metrics.frequentServiceShare).toBe(0.25);
    expect(metrics.frequentServiceHeadwayMinutes).toBe(15);
  });

  it("narrates transit through the lane's own line, not a shape only OSM can fill", async () => {
    const metrics = await persistedMetrics(GTFS_TRANSIT_FIXTURE);
    const summary = (runsInsertMock.mock.calls[0][0] as { summary_text: string }).summary_text;

    // The route used to build this line itself as "including ${busStops} bus
    // stops", which a GTFS summary reports as null — the narrative would have
    // read "including null bus stops".
    expect(summary).toContain(plainRunText(GTFS_TRANSIT_FIXTURE.narrativeLine));
    expect(summary).not.toContain("null bus stops");
    expect(metrics.busStops).toBeNull();
  });

  /**
   * THE CLAIM TIER DOES NOT MOVE — asserted, not assumed.
   *
   * Every corridor screen is `concept-level` by the method, not by the data, and
   * no input may promote one. Better transit evidence makes the screen better
   * evidence; it does not make it a modeled forecast, and it may still not stand
   * behind a CEQA determination.
   */
  it("keeps the decision-use boundary identical whichever source answered", async () => {
    const osm = await persistedMetrics(TRANSIT_FIXTURE);
    expect(osm.decisionUseStatus).toBe(CORRIDOR_DECISION_USE_STATUS);

    vi.clearAllMocks();
    runsInsertMock.mockResolvedValue({ error: null });
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: userFromMock });
    createServiceRoleClientMock.mockReturnValue({ from: serviceFromMock });
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "owner", workspaces: {} },
      error: null,
    });
    validateCorridorGeometryMock.mockReturnValue({ ok: true });
    bboxFromGeojsonMock.mockReturnValue({ minLon: -121.5, minLat: 39.1, maxLon: -121.4, maxLat: 39.2 });
    fetchCensusForCorridorMock.mockResolvedValue(CENSUS_FIXTURE);
    fetchTractOverlayFeaturesMock.mockResolvedValue([]);
    fetchLODESForCorridorMock.mockResolvedValue(LODES_FIXTURE);
    fetchCrashesForStudyAreaMock.mockResolvedValue(CRASHES_FIXTURE);
    fetchCrashPointFeaturesForBboxMock.mockResolvedValue([]);
    screenEquityMock.mockReturnValue(EQUITY_FIXTURE);
    computeCorridorScoresMock.mockReturnValue(SCORES_FIXTURE);
    classifyWalkBikeAccessMock.mockReturnValue(WALK_BIKE_FIXTURE);
    buildAnalysisCostThresholdWarningMock.mockReturnValue(null);
    generateGrantInterpretationMock.mockResolvedValue(INTERPRETATION_RESULT);

    const gtfs = await persistedMetrics(GTFS_TRANSIT_FIXTURE);
    expect(gtfs.decisionUseStatus).toBe(CORRIDOR_DECISION_USE_STATUS);
    expect(gtfs.decisionUseStatus).toBe(osm.decisionUseStatus);
    // And the route reaches it from the constant rather than computing it: the
    // status is fixed by the method, so a derived value would imply a
    // distinction the method does not support.
    expect(resolveDecisionUseDisclosure(gtfs).notRecorded).toBe(false);
  });
});

/**
 * Which state chooses the corridor's crash source.
 *
 * The route may use a state only from an identity it holds or re-resolves,
 * and only when that identity's bbox is the corridor's bbox. Anything else is
 * null, which limits the read to the national source. Each case varies the
 * binding so a route that hardcoded one answer would fail one of them.
 */
describe("/api/analysis crash state", () => {
  const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
  const CORRIDOR_BBOX = { minLon: -119.9, minLat: 39.4, maxLon: -119.7, maxLat: 39.6 };
  const projectMaybeSingleMock = vi.fn();
  const projectSelectMock = vi.fn((columns: string) => {
    void columns;
    return { eq: () => ({ eq: () => ({ maybeSingle: projectMaybeSingleMock }) }) };
  });

  beforeEach(() => {
    vi.clearAllMocks();
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: (table: string) => (table === "projects" ? { select: projectSelectMock } : userFromMock(table)),
    });
    createServiceRoleClientMock.mockReturnValue({ from: serviceFromMock });
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "owner", workspaces: {} },
      error: null,
    });
    runsInsertMock.mockResolvedValue({ error: null });
    validateCorridorGeometryMock.mockReturnValue({ ok: true });
    bboxFromGeojsonMock.mockReturnValue(CORRIDOR_BBOX);
    fetchCensusForCorridorMock.mockResolvedValue(CENSUS_FIXTURE);
    fetchTractOverlayFeaturesMock.mockResolvedValue([]);
    fetchLODESForCorridorMock.mockResolvedValue(LODES_FIXTURE);
    fetchCrashesForStudyAreaMock.mockResolvedValue(CRASHES_FIXTURE);
    fetchTransitAccessForBboxMock.mockResolvedValue(TRANSIT_FIXTURE);
    screenEquityMock.mockReturnValue(EQUITY_FIXTURE);
    computeCorridorScoresMock.mockReturnValue(SCORES_FIXTURE);
    classifyWalkBikeAccessMock.mockReturnValue(WALK_BIKE_FIXTURE);
    buildAnalysisCostThresholdWarningMock.mockReturnValue(null);
    generateGrantInterpretationMock.mockResolvedValue(INTERPRETATION_RESULT);
  });

  async function crashStateFor(body: Record<string, unknown>) {
    const response = await postAnalysis(analysisRequest({ ...VALID_BODY, ...body }));
    expect(response.status).toBe(200);
    expect(fetchCrashesForStudyAreaMock).toHaveBeenCalledTimes(1);
    expect(fetchCrashesForStudyAreaMock.mock.calls[0][1]).toMatchObject({
      keptFiles: { read: expect.any(Function), write: expect.any(Function) },
    });
    const [area] = fetchCrashesForStudyAreaMock.mock.calls[0] as [{ bbox: unknown; stateFips: unknown }];
    expect(area.bbox).toEqual(CORRIDOR_BBOX);
    return area.stateFips;
  }

  it("uses a picked county's state when the server re-resolves it to this bbox", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "county", geoid: "32031", label: "Washoe County", bbox: CORRIDOR_BBOX });
    expect(await crashStateFor({ place: { kind: "county", geoid: "32031" } })).toEqual(["32"]);
    expect(resolvePlaceBoundaryMock).toHaveBeenCalledWith("county", "32031");
  });

  it("uses a different picked county's different state", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "county", geoid: "06057", label: "Nevada County", bbox: CORRIDOR_BBOX });
    expect(await crashStateFor({ place: { kind: "county", geoid: "06057" } })).toEqual(["06"]);
  });

  it("ignores a picked place whose boundary is not this corridor", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({
      kind: "county",
      geoid: "06057",
      label: "Nevada County",
      bbox: { ...CORRIDOR_BBOX, maxLon: -119.0 },
    });
    expect(await crashStateFor({ place: { kind: "county", geoid: "06057" } })).toBeNull();
  });

  it("does not trust a state when the resolver is unreachable", async () => {
    resolvePlaceBoundaryMock.mockRejectedValue(new Error("TIGERweb down"));
    expect(await crashStateFor({ place: { kind: "county", geoid: "06057" } })).toBeNull();
  });

  it("gives a drawn corridor with no place and no project no state", async () => {
    expect(await crashStateFor({})).toBeNull();
    expect(resolvePlaceBoundaryMock).not.toHaveBeenCalled();
  });

  it("accepts a picked town's 10-digit GEOID and uses its state", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "cousub", geoid: "3203190000", label: "Town, NV", bbox: CORRIDOR_BBOX });
    expect(await crashStateFor({ place: { kind: "cousub", geoid: "3203190000" } })).toEqual(["32"]);
  });

  it("accepts a picked tribal area's GEOID and gives it no state", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "aiannh", geoid: "2430R", label: "Navajo Nation Reservation, AZ-NM-UT", bbox: CORRIDOR_BBOX });
    expect(await crashStateFor({ place: { kind: "aiannh", geoid: "2430R" } })).toBeNull();
    expect(resolvePlaceBoundaryMock).toHaveBeenCalledWith("aiannh", "2430R");
  });

  it("refuses a GEOID that is not that kind's format", async () => {
    const response = await postAnalysis(analysisRequest({ ...VALID_BODY, place: { kind: "aiannh", geoid: "06113" } }));
    expect(response.status).toBe(400);
    expect(fetchCrashesForStudyAreaMock).not.toHaveBeenCalled();
  });

  it("refuses a metro area's state, because a metro code names no state", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "metro", geoid: "39900", label: "Reno, NV", bbox: CORRIDOR_BBOX });
    expect(await crashStateFor({ place: { kind: "metro", geoid: "39900" } })).toBeNull();
  });

  it("uses the project's state when the corridor is the project's area, and selects the columns that say so", async () => {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_country_code: "US",
        place_subdivision_code: "NV",
        place_min_lon: CORRIDOR_BBOX.minLon,
        place_min_lat: CORRIDOR_BBOX.minLat,
        place_max_lon: CORRIDOR_BBOX.maxLon,
        place_max_lat: CORRIDOR_BBOX.maxLat,
      },
      error: null,
    });
    expect(await crashStateFor({ projectId: PROJECT_ID })).toEqual(["32"]);
    const selected = String(projectSelectMock.mock.calls[0]?.[0] ?? "").split(",").map((column) => column.trim());
    for (const column of [
      "place_country_code",
      "place_subdivision_code",
      "place_min_lon",
      "place_min_lat",
      "place_max_lon",
      "place_max_lat",
    ]) {
      expect(selected, `project select is missing ${column}`).toContain(column);
    }
    expect(selected).not.toContain("place_geometry_geojson");
  });

  it("does not give a corridor drawn inside a project area the project's state", async () => {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_country_code: "US",
        place_subdivision_code: "CA",
        place_min_lon: -121.3,
        place_min_lat: 39.0,
        place_max_lon: -119.6,
        place_max_lat: 39.7,
      },
      error: null,
    });
    expect(await crashStateFor({ projectId: PROJECT_ID })).toBeNull();
  });

  /** A tribal-area boundary as the resolver answers it, with the Census state list. */
  function tribalBoundary(geoid: string, states: string[]) {
    return { kind: "aiannh", geoid, label: "A tribal area", bbox: CORRIDOR_BBOX, tribalAreaStateFips: states };
  }

  function tribalAreaPassed() {
    const [area] = fetchCrashesForStudyAreaMock.mock.calls[0] as [{ tribalArea?: unknown }];
    return area.tribalArea;
  }

  it("uses a picked tribal area's one Census state, and passes the Census list with it", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue(tribalBoundary("1490R", ["06"]));
    expect(await crashStateFor({ place: { kind: "aiannh", geoid: "1490R" } })).toEqual(["06"]);
    expect(tribalAreaPassed()).toEqual({ censusStateFips: ["06"] });
  });

  it("gives a picked tribal area in another state that other state", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue(tribalBoundary("4690R", ["41"]));
    expect(await crashStateFor({ place: { kind: "aiannh", geoid: "4690R" } })).toEqual(["41"]);
  });

  it("passes every state of a several-state tribal area, never the first alone", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue(tribalBoundary("2430R", ["04", "35", "49"]));
    expect(await crashStateFor({ place: { kind: "aiannh", geoid: "2430R" } })).toEqual(["04", "35", "49"]);
    expect(tribalAreaPassed()).toEqual({ censusStateFips: ["04", "35", "49"] });
  });

  function tribalProject(bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number }) {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_source: "tigerweb",
        place_kind: "aiannh",
        place_ref: "1490R",
        place_country_code: "US",
        place_subdivision_code: null,
        place_min_lon: bbox.minLon,
        place_min_lat: bbox.minLat,
        place_max_lon: bbox.maxLon,
        place_max_lat: bbox.maxLat,
      },
      error: null,
    });
  }

  it("asks the Census Bureau for a saved tribal area's states when the corridor is that area", async () => {
    tribalProject(CORRIDOR_BBOX);
    resolvePlaceBoundaryMock.mockResolvedValue(tribalBoundary("1490R", ["06"]));
    expect(await crashStateFor({ projectId: PROJECT_ID })).toEqual(["06"]);
    expect(resolvePlaceBoundaryMock).toHaveBeenCalledWith("aiannh", "1490R");
    expect(tribalAreaPassed()).toEqual({ censusStateFips: ["06"] });
    const selected = String(projectSelectMock.mock.calls[0]?.[0] ?? "").split(",").map((column) => column.trim());
    for (const column of ["place_source", "place_kind", "place_ref"]) {
      expect(selected, `project select is missing ${column}`).toContain(column);
    }
    expect(selected).not.toContain("place_geometry_geojson");
  });

  it("does not give a corridor drawn inside a tribal-area project that area's state", async () => {
    tribalProject({ minLon: -121.3, minLat: 39.0, maxLon: -119.6, maxLat: 39.7 });
    expect(await crashStateFor({ projectId: PROJECT_ID })).toBeNull();
    expect(resolvePlaceBoundaryMock).not.toHaveBeenCalled();
    expect(tribalAreaPassed()).toBeNull();
  });
});
