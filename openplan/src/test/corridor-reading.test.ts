import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = (file: string) => readFileSync("src/" + file, "utf8");
const css = source("app/globals.css");

it("sizes run controls by the width of their own panel", () => {
  expect(css).toMatch(/@container run-history[^{}]*\{\s*\.module-run-history-layout/);
  expect(css).not.toContain("flex: 0 0 15rem;");
});

it("gives the Safety project selector its own row", () => {
  expect(source("components/safety/safety-workspace.tsx")).toMatch(/action="\/safety" method="get" className="[^"]*basis-full/);
});

it("counts the individual assumptions on the model form as on a scenario card", () => {
  expect(source("app/(app)/models/[modelId]/page.tsx")).toContain("countPlanningFields(planningFields(entry.assumptions_json");
  expect(source("components/scenarios/recorded-fields.tsx")).toContain("countPlanningFields(");
});
