vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";

import { loadNewestReportArtifacts } from "@/lib/reports/newest-artifact";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";

/** A report generated three times, one generated once with no source context, and one never generated. */
function buildDb(): Db {
  const file = (id: string, report_id: string, generated_at: string, sourceContext?: unknown) => ({
    id, report_id, generated_at,
    metadata_json: { htmlContent: `<p>${id}</p>`, ...(sourceContext === undefined ? {} : { sourceContext }) },
  });
  return {
    reports: [{ id: "r-many" }, { id: "r-never" }, { id: "r-once" }],
    report_artifacts: [
      file("a-first", "r-many", "2026-01-05T12:00:00Z", { version: "first" }),
      file("a-early-tie", "r-many", "2026-03-05T12:00:00Z", { scenarioSetLinks: ["older"] }),
      file("a-newest", "r-many", "2026-03-05T12:00:00Z", { version: "newest", scenarioSetLinks: ["latest"] }),
      file("a-second", "r-many", "2026-02-05T12:00:00Z", { version: "second" }),
      file("a-once", "r-once", "2026-02-01T12:00:00Z"),
    ],
  };
}

describe("loadNewestReportArtifacts", () => {
  it("returns each report's newest file with only the comparison links", async () => {
    const fake = createFakeSupabase(buildDb());
    const result = await loadNewestReportArtifacts(fake.client as never, ["r-many", "r-never", "r-once"]);

    expect(result).toEqual({
      data: [
        { report_id: "r-many", generated_at: "2026-03-05T12:00:00Z", metadata_json: { sourceContext: { scenarioSetLinks: ["latest"] } } },
        { report_id: "r-once", generated_at: "2026-02-01T12:00:00Z", metadata_json: null },
      ],
      error: null,
    });
    // The whole stored column holds the document. Only one key of it is asked for.
    expect(fake.selects.reports).not.toMatch(/metadata_json(?!->sourceContext->scenarioSetLinks)/);
  });

  it("keeps a failed read apart from a report with no files", async () => {
    const fake = createFakeSupabase(buildDb(), { reports: "permission denied for table reports" });
    await expect(loadNewestReportArtifacts(fake.client as never, ["r-many"])).resolves.toEqual({
      data: null, error: { message: "permission denied for table reports" },
    });
  });

  it("asks nothing for no reports, and at most 100 ids in one request", async () => {
    const none = createFakeSupabase(buildDb());
    await expect(loadNewestReportArtifacts(none.client as never, [])).resolves.toEqual({ data: [], error: null });
    expect(none.queries).toEqual([]);

    const many = createFakeSupabase(buildDb());
    const ids = ["r-many", ...Array.from({ length: 150 }, (_, index) => `r-absent-${index}`)];
    const result = await loadNewestReportArtifacts(many.client as never, ids);
    expect(result.data?.map((row) => row.report_id)).toEqual(["r-many"]);
    const filters = many.queries.flatMap((query) => query.ops.filter((op) => op.verb === "in").map((op) => (op.args[1] as string[]).length));
    expect(Math.max(...filters)).toBeLessThanOrEqual(100);
  });
});
