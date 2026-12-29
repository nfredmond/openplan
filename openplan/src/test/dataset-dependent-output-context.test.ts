import { describe, expect, it } from "vitest";
import {
  datasetMapFacts,
  resolveDatasetDependentOutputContext,
  toneForDatasetDependentOutputLevel,
} from "@/lib/data-sources/dataset-dependent-output-context";
import { buildReportDatasetOutputContexts } from "@/lib/reports/data-lineage-output-contexts";

const baseline = {
  status: "ready",
  linkedProjectCount: 1,
  lineageLevel: "complete" as const,
  hasMappableGeography: true,
  hasMapLayerAndColor: true,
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
    // The one thing missing, and nothing it already has.
    expect(context.needs).toEqual(["A linked project"]);
    expect(toneForDatasetDependentOutputLevel(context.level)).toBe("neutral");
  });

  it("requires usable lineage and ready status before report appendix handoff", () => {
    const context = resolveDatasetDependentOutputContext({
      ...baseline,
      status: "draft",
      lineageLevel: "partial",
      hasMappableGeography: true,
      hasMapLayerAndColor: false,
    });

    expect(context.level).toBe("review_ready");
    expect(context.label).toBe("Needs details");
    expect(context.hints.find((hint) => hint.key === "report_appendix")?.ready).toBe(false);
    expect(context.needs).toEqual(["Ready status", "More recorded details"]);
    expect(toneForDatasetDependentOutputLevel(context.level)).toBe("warning");
  });

  it.each(["draft", "stale", "refreshing"])(
    "asks a %s dataset that has its geography and map layer for Ready status, not for those",
    (status) => {
      const context = resolveDatasetDependentOutputContext({ ...baseline, status });

      expect(context.level).toBe("review_ready");
      expect(context.needs).toEqual(["Ready status"]);
      // Neither map use is ready, because a map draws only a Ready dataset,
      // and each says that rather than asking for a field already filled.
      expect(
        context.hints
          .filter((hint) => hint.key === "analysis_overlay" || hint.key === "thematic_map")
          .map((hint) => [hint.label, hint.ready, hint.detail])
      ).toEqual([
        ["Showing on a map", false, "Set the status to Ready first."],
        ["Coloring a map", false, "Set the status to Ready first."],
      ]);
      expect(context.detail).not.toMatch(/\bAdd\b/);
    }
  );

  it("lists a geography only when the record lacks it, and never a map layer", () => {
    const context = resolveDatasetDependentOutputContext({
      ...baseline,
      hasMappableGeography: false,
      hasMapLayerAndColor: false,
    });

    expect(context.level).toBe("review_ready");
    expect(context.needs).toEqual(["A mappable geography"]);
    expect(context.detail).toBe(
      "A project uses this dataset. See what is listed under Needs before reports or maps rely on it."
    );
    expect(context.hints.find((hint) => hint.key === "analysis_overlay")?.detail).toBe(
      "Give it a geographic level a map can draw."
    );
    expect(context.hints.find((hint) => hint.key === "thematic_map")?.detail).toBe(
      "Choose a map layer and a color variable."
    );
  });

  it("asks nothing more of a dataset that is ready for reports, whatever map layer it lacks", () => {
    // County level: a map draws it, and no map layer fits it.
    const context = resolveDatasetDependentOutputContext({ ...baseline, hasMapLayerAndColor: false });

    expect(context.label).toBe("Ready for reports");
    expect(context.needs).toEqual([]);
  });

  it("reads the map facts off the record, apart from its status", () => {
    const record = { geography_scope: "tract", geometry_attachment: "analysis_tracts", thematic_metric_key: "pctMinority" };

    expect(datasetMapFacts(record)).toEqual({ hasMappableGeography: true, hasMapLayerAndColor: true });
    expect(datasetMapFacts({ ...record, thematic_metric_key: null }).hasMapLayerAndColor).toBe(false);
    // A layer that does not fit the level colors nothing.
    expect(datasetMapFacts({ ...record, geography_scope: "county" })).toEqual({
      hasMappableGeography: true,
      hasMapLayerAndColor: false,
    });
    expect(datasetMapFacts({ ...record, geography_scope: "route", geometry_attachment: "analysis_corridor" }).hasMapLayerAndColor).toBe(true);
    expect(datasetMapFacts({ ...record, geography_scope: "point", geometry_attachment: "analysis_crash_points" }).hasMapLayerAndColor).toBe(true);
    expect(datasetMapFacts({ geography_scope: "none", geometry_attachment: "none", thematic_metric_key: "pctMinority" })).toEqual({
      hasMappableGeography: false,
      hasMapLayerAndColor: false,
    });
  });

  it("blocks dependent outputs when latest refresh failed", () => {
    const context = resolveDatasetDependentOutputContext({
      ...baseline,
      latestRefreshStatus: "failed",
    });

    expect(context.level).toBe("blocked");
    expect(context.label).toBe("Do not use yet");
    expect(context.detail).toContain("The latest refresh failed or was cancelled");
    expect(context.needs).toEqual(["A refresh that succeeds"]);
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

  it("gives a report the same true first need for a draft dataset with its geography and layer", () => {
    const [context] = buildReportDatasetOutputContexts({
      datasets: [
        {
          id: "d-1",
          name: "Draft tracts",
          status: "draft",
          geography_scope: "tract",
          geometry_attachment: "analysis_tracts",
          thematic_metric_key: "pctMinority",
          citation_text: "ACS 2023 table B03002",
          source_url: "https://example.org/acs",
          license_label: "Public domain",
          vintage_label: "2023",
          schema_version: "v1",
          checksum: "sha256:abc",
          row_count: 120,
          last_refreshed_at: "2026-08-01T00:00:00.000Z",
        },
      ],
      links: [{ dataset_id: "d-1", project_id: "p-1", relationship_type: "reference", linked_at: "2026-08-01T00:00:00.000Z" }],
      refreshJobs: [],
    });

    expect(context.needs).toEqual(["Ready status"]);
  });
});
