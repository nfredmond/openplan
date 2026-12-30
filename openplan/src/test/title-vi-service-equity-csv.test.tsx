import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { parse } from "csv-parse/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TitleViServiceEquityPanel } from "@/components/data-hub/title-vi-service-equity-panel";
import type { TitleViPolicy } from "@/lib/title-vi/policy";
import { compareServiceEquity, type TractServiceRow } from "@/lib/title-vi/service-equity";
import { buildServiceEquityCsv } from "@/lib/title-vi/service-equity-csv";

const POLICY: TitleViPolicy = {
  id: "policy-1", workspaceId: "ws-1", adoptedOn: "2026-01-15", adoptedBy: "Board of Directors", boardActionReference: "Res. 2026-04",
  documentUrl: null, minorityDefinitionMethod: "fixed_threshold", minorityThresholdPct: 50, lowIncomeDefinitionMethod: "service_area_average",
  lowIncomeThresholdPct: null, disparateImpactThresholdPct: 20, disproportionateBurdenThresholdPct: null, standardPeakHeadwayMinutes: null,
  standardOffpeakHeadwayMinutes: null, standardSpanHours: null, standardOnTimePerformancePct: null, standardVehicleLoadNote: null,
  standardServiceAvailabilityNote: null, policyAmenityDistributionNote: null, policyVehicleAssignmentNote: null, supersededAt: null,
};

/** The minority tract has no stop at all, so its headway and span cannot be measured. */
const TRACTS: TractServiceRow[] = [
  { geoid: "focus", populationTotal: 1000, populationWhiteNonHispanic: 200, raceUniverse: 1000, populationBelowPoverty: 300, povertyUniverse: 1000, stopsInTract: 0, stopEventsPerDay: 0, bestPeakHeadwaySeconds: null, bestSpanSeconds: null, routesServing: 0 },
  { geoid: "rest", populationTotal: 2000, populationWhiteNonHispanic: 1800, raceUniverse: 2000, populationBelowPoverty: 100, povertyUniverse: 2000, stopsInTract: 5, stopEventsPerDay: 80, bestPeakHeadwaySeconds: 900, bestSpanSeconds: 54000, routesServing: 2 },
];

const FEED = { versionId: "feed-version-7", computedAt: "2026-12-20T18:05:09.123+00:00" };

function compare(policy: TitleViPolicy, tracts = TRACTS) {
  const result = compareServiceEquity({ serviceDay: "saturday", tracts, policy, tractServiceComputed: true });
  if (!result.ok) throw new Error(result.refusal.message);
  return result.comparison;
}
const rowsOf = (csv: string) => parse(csv, { relax_column_count: true, skip_empty_lines: true }) as string[][];
const measureRow = (rows: string[][], group: string, measure: string) => rows.find((row) => row[0] === group && row[1] === measure);

describe("the service equity file", () => {
  const comparison = compare(POLICY);
  const rows = rowsOf(buildServiceEquityCsv(comparison, POLICY, FEED));

  it("carries each measure as computed, with the adopted policy and the limits", () => {
    for (const [group, measures] of [["Minority tracts", comparison.minorityMeasures], ["Low-income tracts", comparison.lowIncomeMeasures]] as const) {
      for (const entry of measures) {
        expect(measureRow(rows, group, entry.measure.label)?.slice(4, 7)).toEqual(
          [entry.focusValue, entry.comparisonValue, entry.relativeDifferencePct].map((value) => (value === null ? "" : String(value))),
        );
      }
    }
    expect(rows).toContainEqual(["Service day", "Saturday"]);
    expect(rows).toContainEqual(["Policy adopted on", "2026-01-15"]);
    expect(rows).toContainEqual(["Disparate-impact threshold (% worse than the rest of the service area)", "20"]);
    expect(rows).toContainEqual(["Minority tracts", "At or above 50%"]);
    expect(rows).toContainEqual(["Minority tracts", "1", "1000", "1", "1000", ""]);
    expect(rows).toContainEqual(["Transit feed version", "feed-version-7"]);
    expect(rows).toContainEqual(["Service by tract computed", "2026-12-20 18:05 UTC"]);
    expect(rows.find((row) => row[0] === "Not a finding")?.[1]).toMatch(/does not determine that a disparate impact/);
    expect(rows.filter((row) => row[0] === "Limit").map((row) => row[1])).toEqual(comparison.disclosures);
  });

  it("leaves an unmeasured value blank and says so, and keeps a measured 0", () => {
    const headway = measureRow(rows, "Minority tracts", "Best peak headway in the tract")!;
    expect(headway.slice(4, 8)).toEqual(["", "15", "", "Not measurable"]);
    expect(headway.at(-1)).toBe("Not measurable");
    const events = measureRow(rows, "Minority tracts", "Daily stop events available")!;
    expect(events.slice(4, 8)).toEqual(["0", "80", "-100", "Exceeds the adopted threshold"]);
    expect(events.at(-1)).toBe("");
  });

  it("leaves group sizes blank for a half that was not classified, and keeps a real 0", () => {
    const sizes = (policy: TitleViPolicy, tracts = TRACTS) =>
      rowsOf(buildServiceEquityCsv(compare(policy, tracts), policy, FEED))
        .filter((row) => row.length === 6 && /low-income/i.test(row[0]));

    expect(sizes(POLICY, TRACTS.map((tract) => ({ ...tract, populationBelowPoverty: null, povertyUniverse: null })))).toEqual([
      ["Low-income tracts", "", "", "", "", "Not measurable"],
      ["Rest of service area, low-income comparison", "", "", "", "", "Not measurable"],
    ]);
    // Measured, and no tract reaches 90%.
    expect(sizes({ ...POLICY, lowIncomeDefinitionMethod: "fixed_threshold", lowIncomeThresholdPct: 90 })).toEqual([
      ["Low-income tracts", "0", "0", "0", "0", ""],
      ["Rest of service area, low-income comparison", "2", "3000", "1", "1000", ""],
    ]);
  });

  it("says no threshold is adopted for the half that has none", () => {
    expect(rows).toContainEqual(["Disproportionate-burden threshold (% worse than the rest of the service area)", "No threshold adopted"]);
    for (const row of rows.filter((candidate) => candidate[0] === "Low-income tracts" && candidate.length === 12)) {
      expect(row[7]).toBe("No threshold adopted");
    }
  });

  it("keeps a typed formula or comma as text", () => {
    const csv = buildServiceEquityCsv(comparison, { ...POLICY, adoptedBy: "=SUM(1,2)", boardActionReference: "Res. 4, as amended" }, FEED);
    expect(csv).toContain(`"'=SUM(1,2)"`);
    expect(rowsOf(csv)).toContainEqual(["Board action", "Res. 4, as amended"]);
  });
});

describe("downloading it from the panel", () => {
  let pending: Array<{ path: string; answer: (body: unknown) => void }>;
  let blobs: Blob[];
  let names: string[];

  beforeEach(() => {
    pending = []; blobs = []; names = [];
    vi.stubGlobal("fetch", vi.fn((path: string) => {
      // The page's own policy read is behind: an adoption recorded since.
      if (path.includes("/policy?")) return Promise.resolve(new Response(JSON.stringify({ policy: { ...POLICY, adoptedBy: "Another adoption" }, gaps: [], canEdit: false })));
      return new Promise<Response>((resolve) => pending.push({ path, answer: (body) => resolve(new Response(JSON.stringify(body))) }));
    }));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => { blobs.push(blob); return "blob:x"; }, revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  const show = () => render(<TitleViServiceEquityPanel workspaceId="ws-1" today="2026-12-24" />);
  const answerNext = async (index: number, body: unknown) => {
    await waitFor(() => expect(pending).toHaveLength(index + 1));
    await act(async () => { pending[index].answer(body); });
  };
  const button = () => screen.queryByRole("button", { name: "Download CSV" });

  it("saves the comparison on screen, under the policy it was measured with", async () => {
    show();
    expect(button()).toBeNull();
    await answerNext(0, { serviceDay: "saturday", feedVersionId: FEED.versionId, tractServiceComputedAt: FEED.computedAt, policy: POLICY, result: { ok: true, comparison: compare(POLICY) } });
    // The half with no adopted threshold says so on screen too.
    expect(screen.getAllByText("No threshold adopted")).toHaveLength(5);
    fireEvent.click(button()!);
    expect(names).toEqual(["title-vi-service-equity-saturday.csv"]);
    const text = await blobs[0].text();
    expect(text).toBe(buildServiceEquityCsv(compare(POLICY), POLICY, FEED));

    // A newly picked day has nothing to download until its comparison arrives.
    fireEvent.change(screen.getByLabelText("Service day"), { target: { value: "sunday" } });
    await waitFor(() => expect(button()).toBeNull());
  });

  it("names the measured feed and exclusions on screen and in the CSV", async () => {
    show();
    await answerNext(0, { serviceDay: "saturday", feedVersionId: FEED.versionId, feedName: "River Bus",
      excludedFeeds: ["Hill Shuttle", "Lake Express"], tractServiceComputedAt: FEED.computedAt,
      policy: POLICY, result: { ok: true, comparison: compare(POLICY) } });
    expect(screen.getByText(/River Bus/)).toBeInTheDocument();
    expect(screen.getByText(/Hill Shuttle/)).toBeInTheDocument();
    fireEvent.click(button()!);
    const rows = rowsOf(await blobs[0].text());
    expect(rows).toContainEqual(["Transit feed", "River Bus"]);
    expect(rows).toContainEqual(["Feed excluded", "Hill Shuttle"]);
    expect(rows).toContainEqual(["Feed excluded", "Lake Express"]);
  });

  it("labels points, incompatible units and the legacy measure on screen and in the download", async () => {
    show();
    const policy = { ...POLICY, disparateImpactMeasure: "percentage_points" as const, disproportionateBurdenThresholdPct: 10 };
    await answerNext(0, { serviceDay: "saturday", policy, result: { ok: true, comparison: compare(policy) } });
    expect(screen.getByText("-100 percentage points")).toBeInTheDocument();
    expect(screen.getAllByText(/points do not apply/i)).toHaveLength(4);
    // Beside the policy, as the policy read has always said it, and among the limits of the results.
    expect(screen.getAllByText(/confirm.*disproportionate-burden/i)).toHaveLength(2);
    fireEvent.click(button()!);
    const csv = await blobs[0].text();
    expect(csv).toContain("Disparate-impact threshold (percentage points)");
    expect(csv).toMatch(/points do not apply/i);
    expect(csv).toMatch(/confirm.*disproportionate-burden/i);
    expect(csv).toContain("Relative percent");
  });

  it("offers no file when the comparison is refused", async () => {
    show();
    await answerNext(0, { serviceDay: "monday", policy: null, result: { ok: false, refusal: { code: "no_adopted_policy", message: "No adopted policy." } } });
    expect(screen.getByText("No adopted policy.")).toBeInTheDocument();
    expect(button()).toBeNull();
  });
});
