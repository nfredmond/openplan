import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import { resolveScorePresentation, scoreWithheldReason } from "@/lib/analysis/score-presentation";
import { NOT_MEASURED_METHOD, transitFrequencyHalfNote } from "@/lib/data-sources/transit/method";

const source = (file: string) => readFileSync("src/" + file, "utf8");
const css = source("app/globals.css");

it("sizes run controls by the width of their own panel", () => {
  expect(css).toMatch(/@container run-history[^{}]*\{\s*\.module-run-history-layout/);
  expect(css).not.toContain("flex: 0 0 15rem;");
});

it("gives the Safety project selector its own row", () => {
  expect(source("components/safety/safety-workspace.tsx")).toMatch(/action="\/safety" method="get" className="[^"]*basis-full/);
});

it("keeps print headings and the financial introduction with the following content", () => {
  expect(source("app/api/report/route.ts")).toMatch(/@media print[\s\S]*?h1, h2 \{[^}]*break-after: avoid/);
  expect(css).toMatch(/\.published-reading h2 \+ p[^{}]*\{[^}]*break-after: avoid/);
});

it("states the limit for unmeasured transit without claiming stop density was measured", () => {
  expect(transitFrequencyHalfNote(NOT_MEASURED_METHOD)).toContain("Transit stops were not measured for this run.");
  expect(transitFrequencyHalfNote(NOT_MEASURED_METHOD)).toContain("No transit source answered");
  expect(presentRunSummary("Not measured cannot say how often service calls at a stop, so the accessibility score's transit term is stop density alone.", {}).text)
    .toContain("No transit source answered");
});

it("gives each part's reason for a newly withheld composite, under a heading that says it is withheld", () => {
  const presentation = resolveScorePresentation({ dataQuality: {} } as Parameters<typeof resolveScorePresentation>[0]);
  expect(presentation.overall.withheldReason).toMatch(/^Accessibility is withheld because [^.]+\. Safety is withheld/);
});

it("keeps the reason when displaying a saved withheld score", () => {
  const reason = "The composite is withheld because Accessibility is withheld because transit inputs are unavailable.";
  const saved = { scorePresentation: { overall: { eligible: false, withheldReason: reason } } };
  expect(presentRunSummary(`Overall: ${reason}`, {}).text).toBe("Overall: withheld. Accessibility is withheld because transit inputs are unavailable.");
  expect(scoreWithheldReason(saved, "overallScore")).toBe("Accessibility is withheld because transit inputs are unavailable.");
  expect(saved.scorePresentation.overall.withheldReason).toBe(reason);
});

it("counts the individual assumptions on the model form as on a scenario card", () => {
  expect(source("app/(app)/models/[modelId]/page.tsx")).toContain("countPlanningFields(planningFields(entry.assumptions_json");
  expect(source("components/scenarios/recorded-fields.tsx")).toContain("countPlanningFields(");
});

it("uses planning terms and keeps internal identifiers off the result cards", () => {
  const screens = ["app/(app)/explore/_components/explore-current-result-card.tsx",
    "app/(app)/explore/_components/explore-run-comparison-card.tsx", "app/(app)/scenarios/[scenarioSetId]/page.tsx",
    "components/scenarios/guided-comparison-save-panel.tsx", "components/scenarios/scenario-entry-registry.tsx", "components/models/model-run-manager.tsx",
    "components/models/model-creator.tsx", "lib/models/catalog.ts", "app/(app)/models/[modelId]/page.tsx"];
  const stale = /single-run posture|comparison artifact|Analysis Studio|Open in Studio|Audit note|Candidate run|Sort \{|Query text|raw corridor GeoJSON|policy knobs|outward modeling claims|input snapshot posture|>\{(?:analysisResult.runId|comparisonRun.id)\}</;
  expect(screens.filter(file => stale.test(source(file)))).toEqual([]);
});
