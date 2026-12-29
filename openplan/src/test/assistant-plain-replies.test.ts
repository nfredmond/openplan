import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_READ_SUBJECTS,
  type AssistantContext,
  type ModelAssistantContext,
  type PlanAssistantContext,
  type ReportAssistantContext,
  type RtpRegistryAssistantContext,
  type RunAssistantContext,
  type ScenarioAssistantContext,
} from "@/lib/assistant/context";
import { getAssistantActions } from "@/lib/assistant/catalog";
import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";
import { buildWorkspaceOperationsSummaryFromSourceRows } from "@/lib/operations/workspace-summary";

/**
 * The built-in replies for the RTP list, plans, scenario sets, models, reports and
 * runs: what a planner with no AI key reads. Two rules hold on every one of them.
 * A read that failed is unknown, never a zero or a missing item. And the words are
 * the ones on the page, without counters at zero, web paths or internal terms.
 */
const workspace = { id: "workspace-1", name: "Test Workspace", role: "owner" };
const NOW = "2026-04-14T06:30:00.000Z";
const failed = (label: string) => [{ label, message: "permission denied" }];
const operationsSummary = buildWorkspaceOperationsSummaryFromSourceRows({
  projects: [], plans: [], programs: [], reports: [], fundingOpportunities: [],
});

function plan(overrides: Partial<PlanAssistantContext> = {}): PlanAssistantContext {
  return {
    kind: "plan", workspace, project: { id: "project-1", name: "Main Street" },
    plan: {
      id: "plan-1", title: "Corridor plan", summary: null, status: "active", planType: "corridor",
      geographyLabel: null, horizonYear: 2045, updatedAt: NOW,
    },
    readiness: {
      label: "Setup in progress", reason: "Link a scenario set to this plan.", tone: "warning", ready: false,
      checks: [], readyCheckCount: 3, totalCheckCount: 4, missingCheckCount: 1,
      missingCheckLabels: ["Scenario set"], nextSteps: ["Link a scenario set to this plan."],
    },
    artifactCoverage: {}, workflow: {}, operationsSummary,
    linkageCounts: { scenarios: 0, engagementCampaigns: 1, reports: 0, relatedProjects: 1 },
    ...overrides,
  } as unknown as PlanAssistantContext;
}

function scenario(overrides: Partial<ScenarioAssistantContext> = {}): ScenarioAssistantContext {
  return {
    kind: "scenario_set", workspace, project: null,
    scenarioSet: { id: "set-1", title: "Bridge options", summary: null, planningQuestion: null, status: "active" },
    baselineEntry: null, alternativeCount: 0, comparisonBoard: [], linkedReports: [],
    comparisonSummary: { totalAlternatives: 0, readyAlternatives: 0, blockedAlternatives: 0, baselineIssueCount: 0 },
    ...overrides,
  } as unknown as ScenarioAssistantContext;
}

function model(overrides: Partial<ModelAssistantContext> = {}): ModelAssistantContext {
  return {
    kind: "model", workspace, schemaPending: false, launchTemplate: {}, scenarioEntryOptions: [],
    model: {
      id: "model-1", title: "County model", status: "draft", modelFamily: "travel_demand",
      summary: null, projectId: null, scenarioSetId: null,
    },
    readiness: {
      label: "Setup in progress", reason: "Link the input datasets.", ready: false, checks: [],
      readyCheckCount: 2, totalCheckCount: 5, missingCheckCount: 3,
      missingCheckLabels: ["Input datasets", "Scenario set", "Validation"], nextSteps: [],
    },
    workflow: {}, linkageCounts: { runs: 0, reports: 0, datasets: 0, plans: 0 },
    recentModelRuns: [{ id: "run-1", runTitle: "First run", status: "succeeded", engineKey: "aequilibrae" }],
    ...overrides,
  } as unknown as ModelAssistantContext;
}

function report(overrides: Partial<ReportAssistantContext> = {}): ReportAssistantContext {
  return {
    kind: "report", workspace, project: null, engagementCampaign: null, rtpCycle: null, sourceContext: null,
    report: {
      id: "report-1", title: "Corridor report", summary: null, status: "generated", reportType: "analysis_summary",
      packetFreshness: { label: "Packet current", tone: "success", detail: "The latest file is current." },
      rtpCycleId: null, generatedAt: NOW, latestArtifactKind: "pdf", updatedAt: NOW,
    },
    sectionCount: 4, enabledSections: 3, artifactCount: 1,
    runs: [{ id: "run-1", title: "Crosswalk screen", summaryText: null, createdAt: NOW }],
    latestArtifact: { id: "file-1", artifactKind: "pdf", generatedAt: NOW },
    runAudit: [{ runId: "run-1", gate: { decision: "PASS", missingArtifacts: [] } }],
    ...overrides,
  } as unknown as ReportAssistantContext;
}

function registry(overrides: Partial<RtpRegistryAssistantContext> = {}): RtpRegistryAssistantContext {
  return {
    kind: "rtp_registry", workspace, defaultModelingCountyRunId: null, operationsSummary,
    counts: {
      cycles: 2, draftCycles: 2, publicReviewCycles: 0, adoptedCycles: 0, archivedCycles: 0,
      packetReports: 0, noPacketCount: 2, refreshRecommendedCount: 0,
    },
    recommendedCycle: {
      id: "rtp-1", title: "2050 plan", status: "draft", packetFreshnessLabel: "No packet",
      packetReportCount: 0, updatedAt: NOW,
    },
    ...overrides,
  };
}

const run: RunAssistantContext = {
  kind: "run", workspace, baselineRun: null,
  run: { id: "run-1", title: "Crosswalk screen", summary: null, createdAt: NOW, queryText: null, metrics: { overallScore: 60 } },
};

const INTERNAL_WORDS = /\b(operator|posture|queue|lane|surface|copilot|anchor|follow-through|workflow|grounded|provenance)\b/i;

/** The words written for a suggested action's label, status and reason, on every branch. */
function writtenCardText(source: string): string[] {
  const texts: string[] = [];
  const collect = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) texts.push(node.text);
    else if (ts.isTemplateExpression(node)) {
      texts.push([node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("X"));
      node.templateSpans.forEach((span) => collect(span.expression));
    } else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(collect);
    else if (!ts.isPropertyAccessExpression(node)) ts.forEachChild(node, collect);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === "quickLink") collect(node.arguments[1]);
    if (ts.isPropertyAssignment(node) && ["label", "statusLabel", "reason"].includes(node.name.getText())) collect(node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("operations.ts", source, ts.ScriptTarget.Latest, true));
  return texts;
}

/** Everything a planner reads in the drawer, without the links' addresses. */
function spoken(context: AssistantContext): string {
  const preview = buildAssistantPreview(context);
  const replies = getAssistantActions(context.kind).map((action) => buildAssistantResponse(context, action.id));
  return [
    preview.summary, ...preview.facts, preview.operatorCue?.title, preview.operatorCue?.detail,
    ...replies.flatMap((reply) => [reply.title, reply.summary, ...reply.findings, ...reply.nextSteps, ...reply.evidence, reply.caution]),
  ].filter(Boolean).join("\n").replace(/\]\([^)]*\)/g, "]");
}

describe("built-in replies when a read fails", () => {
  it("does not say RTP cycles lack a board packet when the packets were not read", () => {
    expect(spoken(registry())).toContain("2 RTP cycles have no finished board packet.");
    const text = spoken(registry({ unreadable: failed(ASSISTANT_READ_SUBJECTS.packetReports) }));
    expect(text).toContain("Unknown: which cycles have a current board packet.");
    expect(text).not.toMatch(/no finished board packet|Make the board packet|is current\./);
  });

  it("does not call a plan's links missing, or tell anyone to add them, when they were not read", () => {
    expect(spoken(plan())).toContain("Still missing: scenario set.");
    const text = spoken(plan({ unreadable: failed(ASSISTANT_READ_SUBJECTS.scenarioSets) }));
    expect(text).toContain("Unknown: what this plan is missing.");
    expect(text).not.toMatch(/Still missing|Link a scenario set|Finish the plan checklist|Nothing on the plan checklist/);
  });

  it("does not ask for a baseline when the scenarios were not read", () => {
    expect(spoken(scenario())).toContain("No baseline is set.");
    const text = spoken(scenario({ unreadable: failed(ASSISTANT_READ_SUBJECTS.scenarioEntries) }));
    expect(text).toContain("Unknown: which alternatives can be compared.");
    expect(text).not.toMatch(/No baseline|No alternatives|Set up a comparison|needs a baseline/);
  });

  it("does not count a model's setup checks when its links were not read", () => {
    expect(spoken(model())).toContain("2 of 5 setup checks passed.");
    const text = spoken(model({ unreadable: failed(ASSISTANT_READ_SUBJECTS.modelLinks) }));
    expect(text).toContain("Unknown: how many setup checks have passed.");
    expect(text).not.toMatch(/setup checks passed|Still missing|Link the input datasets|Finish the setup checks/);
  });

  it("does not offer the first-run guide when the run history was not read", () => {
    const reply = buildAssistantResponse(
      model({ recentModelRuns: [], unreadable: failed(ASSISTANT_READ_SUBJECTS.modelRuns) }), "model-launch");
    expect(reply.title).toBe("Next run of County model");
    expect(reply.findings.join("\n")).toContain("Unknown: this model's run history.");
    expect(reply.findings.join("\n")).not.toContain("has not been run");
  });
});

describe("the release check on a report", () => {
  const release = (overrides: Partial<ReportAssistantContext> = {}) => buildAssistantResponse(report(overrides), "report-release");

  it("is clear only when the file is current, every source check passed and the runs were read", () => {
    expect(release().summary).toBe("The latest file is current. Review it before release.");
  });

  it("is not ready when a source run check did not pass", () => {
    const reply = release({ runAudit: [
      { runId: "run-1", gate: { decision: "HOLD", missingArtifacts: ["Crash data"] } },
      { runId: "run-2", gate: { decision: "PASS", missingArtifacts: [] } },
    ] });
    expect(reply.summary).toBe("Not ready for release.");
    expect(reply.findings).toContain("1 of 2 source run checks did not pass.");
  });

  it("is unknown when the source runs were not read", () => {
    const reply = release({ runs: [], unreadable: failed(ASSISTANT_READ_SUBJECTS.reportRuns) });
    expect(reply.summary).toContain("Unknown: whether this report is ready for release.");
  });
});

describe("the words in the built-in replies", () => {
  it.each<[string, AssistantContext]>([
    ["RTP list", registry()], ["plan", plan()], ["scenario set", scenario()], ["model", model()],
    ["model with no runs", model({ recentModelRuns: [] })], ["report", report()], ["run", run],
  ])("says no internal word, bare web path, dash or empty count: %s", (_name, context) => {
    const text = spoken(context);
    expect(text).not.toMatch(INTERNAL_WORDS);
    expect(text).not.toMatch(/(^|\s)\/[a-z]+/m);
    expect(text).not.toMatch(/(^|[\s:])0 [a-z]/m);
    // The first-run guide quotes the model page's own engine text, so its punctuation is not checked here.
    if (!text.includes("Engine, ")) expect(text).not.toContain("\u2014");
    expect(text).not.toMatch(/undefined|null|\bNaN\b|\w_\w/);
  });

  it("keeps every suggested action's label, status and reason short and plain", () => {
    const texts = writtenCardText(readFileSync(path.join(process.cwd(), "src/lib/assistant/operations.ts"), "utf8"));
    expect(texts.length).toBeGreaterThan(150);
    expect(texts).toContain("This RTP cycle has no board packet. This creates one and its first file.");
    const problems = texts.filter((text) =>
      INTERNAL_WORDS.test(text) || /\b(triage|honest|truthful|assistant|artifact|custody|register|route)\b|execute action|\u2014/i.test(text) || text.length > 200);
    expect(problems).toEqual([]);
  });

  it("does not turn a link typed into a record into a link in the reply", () => {
    const typed = plan();
    const context = plan({ plan: { ...typed.plan, title: "See [terms](/typed-link)", summary: "See [terms](/typed-link)." } });
    const replies = getAssistantActions("plan").map((action) => buildAssistantResponse(context, action.id));
    for (const shown of [buildAssistantPreview(context), replies]) {
      expect(JSON.stringify(shown)).toContain("[terms] (/typed-link)");
      expect(JSON.stringify(shown)).not.toContain("](/typed-link)");
    }
  });

  it("links every next step to a page", () => {
    for (const context of [registry(), plan(), scenario(), model(), report(), run] as AssistantContext[]) {
      for (const action of getAssistantActions(context.kind)) {
        expect(buildAssistantResponse(context, action.id).nextSteps.join(" "), `${context.kind} ${action.id}`).toMatch(/\]\(\/[a-z-]+/);
      }
    }
  });
});
