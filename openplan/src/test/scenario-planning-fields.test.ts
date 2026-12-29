import { describe, expect, it } from "vitest";
import { DEFAULT_TRIP_GEN_RATES } from "@/lib/models/ite-rates";
import { computeTripGeneration } from "@/lib/models/ite-trip-generation";
import { guidedBuildAssumptions } from "@/lib/models/project-comparison";
import {
  buildScenarioComparisonSourceContext,
  comparePlanningFields,
  planningFields,
  planningValue,
  summarizePlanningFields,
} from "@/lib/scenarios/comparison-source-context";

const compare = (baseline: Record<string, unknown>, alternative: Record<string, unknown>) =>
  comparePlanningFields(planningFields(baseline), planningFields(alternative));
const list = (input: Record<string, unknown>) =>
  Array.from(planningFields(input).listed.values(), ({ label, value }) => `${label}: ${value}`);

describe("scenario planning fields", () => {
  it("counts every recorded value it does not list, at any depth, and whether it differs", () => {
    const result = compare(
      { baseYear: 2020, toll_per_mile: 0, transitService: { serviceHours: 4, vendorCode: "A" }, empty: null },
      { baseYear: 2020, toll_per_mile: 0.25, transitService: { serviceHours: 4, vendorCode: "A" }, lanes_added: 2 },
    );
    expect(result).toEqual({ changes: [], notListed: 3, notListedDiffer: 2 });
  });

  it("lists a name a planner typed, keeps a program's own key out, and names a blank field", () => {
    const fields = planningFields({ "Toll per mile": 0.25, toll_per_mile: 1, solverKey: "x", lanes: null, solverSeed: null });
    expect([...fields.listed.values()].map(({ label, value }) => `${label}: ${value}`)).toEqual(["Toll per mile: 0.25"]);
    expect(fields.other.size).toBe(2);
    expect([...fields.blank.values()]).toEqual(["Lanes"]);
  });

  it("lists plain lists and counts nested ones", () => {
    expect(compare({ projectPackage: ["A", "B"] }, { projectPackage: ["A", "C"] }).changes).toEqual([
      { label: "Project package", change: "Changed", baseline: "A, B", alternative: "A, C" },
    ]);
    expect(compare({ projectPackage: [{ id: 1 }] }, { projectPackage: [{ id: 2 }] }))
      .toEqual({ changes: [], notListed: 1, notListedDiffer: 1 });
  });

  it("counts parts of a trip program or project change it cannot name", () => {
    const program = (extra: object, item: object) => ({ tripGenProgram: { lineItems: [{ rateKey: "hotel", quantity: 1, ...item }], ...extra } });
    expect(compare(program({}, {}), program({ peakHourNote: "x" }, { phase: 2 })))
      .toEqual({ changes: [], notListed: 2, notListedDiffer: 2 });
    expect(compare({ tripGenProgram: { lineItems: [] } }, { tripGenProgram: { lineItems: [{ rateKey: "hotel" }] } }).notListedDiffer).toBe(1);
    expect(planningFields(guidedBuildAssumptions({ kind: "assigned_auto_trip_change_pct", autoTripChangePct: 5, basis: "staff report 3/2025" })).other.size).toBe(0);
    expect(list(guidedBuildAssumptions({ kind: "assigned_auto_trip_change_pct", autoTripChangePct: 5, basis: "staff report 3/2025" })))
      .toEqual(["Assigned auto trip change: 5%", "Basis for trip change: staff report 3/2025"]);
  });

  it("names every default land use, as entered and as the trip engine stores it", () => {
    const items = DEFAULT_TRIP_GEN_RATES.map(({ key }) => ({ rateKey: key, quantity: 11 }));
    const stored = computeTripGeneration({ lineItems: items, avgTripLengthMiles: 5, comparisonBasis: "no_build_zero" }).lineItems;
    for (const lineItems of [items, stored]) {
      const rows = list({ tripGenProgram: { lineItems } });
      for (const { landUse, unitBasis } of DEFAULT_TRIP_GEN_RATES) {
        expect(rows.some((row) => row.startsWith(`${landUse} · Quantity: 11 ${unitBasis === "ksf" ? "× 1,000 sq ft" : ""}`))).toBe(true);
      }
      expect(rows.join()).not.toContain("hidden");
    }
  });

  it.each(["OSM extract 2025/06", "Risk-adjusted growth", "Remote worker share", "Hotel/Motel", "Two lanes\neach way", "https://data.example.gov/network"])(
    "shows ordinary planning text: %s", (text) => expect(planningValue(text)).toBe(text));

  it.each(["C:\\private\\network.csv", "/private/network", "see ~/models/net.gpkg", "api_key=abc", "password: abc",
    '{"key":"abc"}', "https://user:pass@example.gov/x", "sk-abcdefgh1234", "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4"])(
    "hides a path or key: %s", (text) => expect(planningValue(text)).toBe("Private value hidden"));

  it("still reports a change between two hidden values without showing either", () => {
    expect(compare({ networkSource: "/srv/old/net" }, { networkSource: "/srv/new/net" }).changes).toEqual([
      { label: "Network source", change: "Changed", baseline: "Private value hidden", alternative: "Private value hidden" },
    ]);
  });

  it("treats two spellings of one field as the same field", () => {
    expect(compare({ geography: "District" }, { geographyLabel: "District" }).changes).toEqual([]);
    expect(compare({ network_source: "OSM" }, { networkSource: "County" }).changes).toMatchObject([{ change: "Changed" }]);
  });

  it("keeps the card and the saved comparison text short however long the program is", () => {
    const assumptions = { baseYear: 2020, toll: 1, tripGenProgram: {
      lineItems: Array.from({ length: 50 }, () => ({ rateKey: "hotel", quantity: 1, passByShare: 0 })),
    } };
    const summary = "Base year: 2020 · Hotel · Quantity: 1 rooms · Hotel · Pass-by share: 0 · 99 more";
    expect(summarizePlanningFields(planningFields(assumptions))).toBe(summary);
    const entry = { id: "a", label: "A", assumptions_json: assumptions };
    expect(buildScenarioComparisonSourceContext({ baselineEntry: entry, candidateEntry: entry }).baselineAssumptions)
      .toBe(`Baseline: ${summary}`);
  });
});
