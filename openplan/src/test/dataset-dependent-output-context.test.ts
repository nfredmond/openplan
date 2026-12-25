import { describe, expect, it } from "vitest";
import {
  resolveDatasetDependentOutputContext,
  toneForDatasetDependentOutputLevel,
} from "@/lib/data-sources/dataset-dependent-output-context";

const baseline = {
  status: "ready",
  linkedProjectCount: 1,
  lineageLevel: "complete" as const,
  overlayReady: true,
  thematicReady: true,
  latestRefreshStatus: "succeeded",
};

describe("dataset dependent output context", () => {
  it("marks linked, lineage-backed map datasets as output-ready", () => {
    const context = resolveDatasetDependentOutputContext(baseline);

    expect(context).toMatchObject({
      level: "output_ready",
      label: "Ready for reports",
      dependentOutputCount: 4,
      needs: [],
    });
    expect(context.hints.map((hint) => [hint.key, hint.ready])).toEqual([
      ["project_link", true],
      ["analysis_overlay", true],
      ["thematic_map", true],
      ["report_appendix", true],
    ]);
    expect(toneForDatasetDependentOutputLevel(context.level)).toBe("success");
  });

  it("keeps unlinked datasets in registry-only posture even with complete lineage", () => {
    const context = resolveDatasetDependentOutputContext({
      ...baseline,
      linkedProjectCount: 0,
    });

    expect(context.level).toBe("registry_only");
    expect(context.label).toBe("No linked project");
    expect(context.needs).toContain("A linked project");
    expect(context.needs).toContain("Report-ready details");
    expect(toneForDatasetDependentOutputLevel(context.level)).toBe("neutral");
  });

  it("requires usable lineage and ready status before report appendix handoff", () => {
    const context = resolveDatasetDependentOutputContext({
      ...baseline,
      status: "draft",
      lineageLevel: "partial",
      overlayReady: true,
      thematicReady: false,
    });

    expect(context.level).toBe("review_ready");
    expect(context.label).toBe("Needs details");
    expect(context.hints.find((hint) => hint.key === "report_appendix")?.ready).toBe(false);
    expect(context.needs).toEqual(expect.arrayContaining(["A map layer and color variable", "Report-ready details"]));
    expect(toneForDatasetDependentOutputLevel(context.level)).toBe("warning");
  });

  it("blocks dependent outputs when latest refresh failed", () => {
    const context = resolveDatasetDependentOutputContext({
      ...baseline,
      latestRefreshStatus: "failed",
    });

    expect(context.level).toBe("blocked");
    expect(context.label).toBe("Do not use yet");
    expect(context.detail).toContain("The latest refresh failed or was cancelled");
    expect(toneForDatasetDependentOutputLevel(context.level)).toBe("danger");
  });

  it("surfaces refresh review for stale or running datasets with dependent projects", () => {
    const staleContext = resolveDatasetDependentOutputContext({
      ...baseline,
      status: "stale",
      latestRefreshStatus: "succeeded",
    });
    const runningContext = resolveDatasetDependentOutputContext({
      ...baseline,
      status: "ready",
      latestRefreshStatus: "running",
    });

    expect(staleContext.level).toBe("review_ready");
    expect(staleContext.label).toBe("Check the refresh");
    expect(runningContext.level).toBe("review_ready");
    expect(runningContext.label).toBe("Check the refresh");
  });
});
