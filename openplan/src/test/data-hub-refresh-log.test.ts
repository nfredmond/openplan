import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { datasetCheck, describeRefreshJobStatus } from "@/lib/data-sources/refresh-log";
import { buildReportRefreshLogNote } from "@/lib/reports/data-lineage-output-contexts";

describe("describeRefreshJobStatus", () => {
  it("covers every status value the data_refresh_jobs CHECK constraint admits", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260313000014_data_hub_module.sql"),
      "utf8"
    );
    const checkMatch = migration.match(
      /status TEXT NOT NULL DEFAULT 'queued' CHECK \(\s*status IN \(([^)]+)\)/
    );
    expect(checkMatch).not.toBeNull();
    const statuses = [...checkMatch![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(statuses).toEqual(["queued", "running", "succeeded", "failed", "cancelled"]);

    for (const status of statuses) {
      const descriptor = describeRefreshJobStatus(status);
      // Every stored status renders as recorded state, never as orchestrated work.
      expect(descriptor.label, status).toMatch(/^Recorded/);
      expect(descriptor.caveat.length, status).toBeGreaterThan(0);
    }
  });

  it("renders queued as a planned refresh that OpenPlan will not run", () => {
    const descriptor = describeRefreshJobStatus("queued");
    expect(descriptor.label).toBe("Recorded as planned");
    expect(descriptor.tone).toBe("neutral");
    expect(descriptor.caveat).toMatch(/OpenPlan does not run refreshes/);
  });

  it("renders running as operator-reported progress", () => {
    const descriptor = describeRefreshJobStatus("running");
    expect(descriptor.label).toBe("Recorded as in progress");
    expect(descriptor.tone).toBe("info");
    expect(descriptor.caveat).toMatch(/OpenPlan does not run or watch the refresh/);
  });

  it("renders succeeded as recorded completion, not an execution claim", () => {
    const descriptor = describeRefreshJobStatus("succeeded");
    expect(descriptor.label).toBe("Recorded as completed");
    expect(descriptor.tone).toBe("success");
    expect(descriptor.caveat).toMatch(/OpenPlan did not run it/);
  });

  it("renders failed and cancelled as reported outcomes", () => {
    const failed = describeRefreshJobStatus("failed");
    expect(failed.label).toBe("Recorded as failed");
    expect(failed.tone).toBe("danger");

    const cancelled = describeRefreshJobStatus("cancelled");
    expect(cancelled.label).toBe("Recorded as cancelled");
    expect(cancelled.tone).toBe("warning");
  });

  it("treats an unknown or missing status as documentation", () => {
    for (const status of ["archived", "", null, undefined]) {
      const descriptor = describeRefreshJobStatus(status);
      expect(descriptor.label).toBe("Recorded: status unknown");
      expect(descriptor.tone).toBe("neutral");
    }
  });

  it("appends a scheduled-mode note that denies a scheduler exists", () => {
    const descriptor = describeRefreshJobStatus("queued", "scheduled");
    expect(descriptor.caveat).toMatch(/OpenPlan runs no schedule/);
  });

  it("leaves the caveat alone for an unknown refresh mode", () => {
    const plain = describeRefreshJobStatus("queued");
    const withMode = describeRefreshJobStatus("queued", "somehow_else");
    expect(withMode.caveat).toBe(plain.caveat);
  });
});

describe("buildReportRefreshLogNote", () => {
  it("returns null when the latest entries per dataset are terminal", () => {
    expect(
      buildReportRefreshLogNote([
        {
          dataset_id: "dataset-1",
          status: "succeeded",
          started_at: null,
          completed_at: "2026-03-28T13:00:00.000Z",
          created_at: "2026-03-28T12:45:00.000Z",
        },
        {
          dataset_id: "dataset-1",
          // Older queued row: superseded by the newer succeeded entry above.
          status: "queued",
          started_at: null,
          completed_at: null,
          created_at: "2026-03-27T12:45:00.000Z",
        },
      ])
    ).toBeNull();
  });

  it("frames a queued latest entry as recorded, not orchestrated", () => {
    const note = buildReportRefreshLogNote([
      {
        dataset_id: "dataset-1",
        status: "queued",
        refresh_mode: "manual",
        started_at: null,
        completed_at: null,
        created_at: "2026-03-28T12:45:00.000Z",
      },
    ]);

    expect(note).toMatch(/Recorded as planned/);
    expect(note).toMatch(/OpenPlan does not run refreshes/);
  });

  it("returns null for an empty log", () => {
    expect(buildReportRefreshLogNote([])).toBeNull();
  });
});

describe("dataset check dates", () => {
  const check = (cadence: string, last: string | null, today = "2024-02-29", zone: string | null = "America/Los_Angeles", completed: string[] | null = []) =>
    datasetCheck({ status: "ready", refresh_cadence: cadence, last_refreshed_at: last }, completed, today, zone);

  it("uses the workspace day and clamps shorter months, including leap years", () => {
    const instant = "2024-02-01T06:00:00Z";
    expect(check("monthly", instant)).toEqual({ state: "due", day: "2024-02-29" });
    expect(check("monthly", instant, "2024-02-28")).toEqual({ state: "upcoming", day: "2024-02-29" });
    expect(check("monthly", "2023-01-31")).toEqual({ state: "due", day: "2023-02-28" });
    expect(check("quarterly", "2023-11-30").day).toBe("2024-02-29");
    expect(check("annual", "2024-02-29").day).toBe("2025-02-28");
    expect(check("weekly", "2023-12-31").day).toBe("2024-01-07");
    expect(check("daily", "2023-12-31").day).toBe("2024-01-01");
  });

  it("counts from the newest completed log entry, and claims no date when the log could not be read", () => {
    const zone = "America/Los_Angeles";
    expect(check("monthly", "2023-12-10").state).toBe("due");
    expect(check("monthly", "2023-12-10", "2024-02-29", zone, ["2024-01-05T12:00:00Z", "2024-02-21T04:00:00Z", "2023-11-01T00:00:00Z"]))
      .toEqual({ state: "upcoming", day: "2024-03-20" });
    expect(check("monthly", null, "2024-02-29", zone, ["2024-01-31T20:00:00Z"])).toEqual({ state: "due", day: "2024-02-29" });
    // An older entry never moves the date back, and one dated ahead never counts.
    expect(check("monthly", "2024-02-20", "2024-02-29", zone, ["2024-01-01", "2024-06-01"]).day).toBe("2024-03-20");
    expect(check("monthly", "2024-02-20", "2024-02-29", zone, null)).toEqual({ state: "unknown", day: null });
    expect(check("manual", null, "2024-02-29", zone, null).state).toBe("unscheduled");
  });

  it("never invents a schedule or substitutes a calendar or refresh date", () => {
    for (const cadence of ["ad_hoc", "manual"]) expect(check(cadence, "2023-01-01")).toEqual({ state: "unscheduled", day: null });
    for (const last of [null, "missing", "2025-01-01"]) expect(check("monthly", last)).toEqual({ state: "unknown", day: null });
    expect(check("daily", "2023-12-31", "2024-02-29", null).state).toBe("unknown");
    expect(check("other", "2023-12-31").state).toBe("unknown");
  });
});
