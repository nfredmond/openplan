import { describe, expect, it } from "vitest";
import { identifySeededCatalogKey } from "@/lib/grants/atp-packet";
import { usFederalPrograms } from "@/lib/grants/programs/us-federal";

/**
 * A PROGRAM SUMMARY STATES FACTS, NOT PRAISE.
 *
 * A tracked opportunity copies its program's summary, and the SS4A packet
 * prints it on the cover. The SS4A summary said its planning grants were "very
 * accessible to small and rural agencies", which no source says. It now states
 * what USDOT's FY 2026 SS4A NOFO (DOT-SS4A-FY26-01, issued March 27, 2026)
 * states: who may apply, the two grant types and the match. The other federal
 * summaries lost the same class of phrase and kept their facts.
 *
 * Blind category: a promotional phrase not on the list below, and whether a
 * stated fact is still current. Opportunities tracked before this change keep
 * the summary they copied.
 */

const PROMOTIONAL = [
  /\bvery\b/i,
  /\bworkhorse\b/i,
  /\bbackbone\b/i,
  /\bhighly competitive\b/i,
  /\btransformative\b/i,
  /\bone of the few\b/i,
  /\bthe standard source\b/i,
  /\boverlaps heavily\b/i,
  /\bdirectly relevant\b/i,
  /\bpairs naturally\b/i,
  /\brealistic path\b/i,
  /\bgateway\b/i,
  /\bideal\b/i,
  /\bperfect for\b/i,
  /\brobust\b/i,
];

const ss4a = usFederalPrograms.programs.find((program) => program.key === "ss4a")!;

describe("federal program summaries", () => {
  it("carry no promotional phrase", () => {
    const found = usFederalPrograms.programs.flatMap((program) =>
      PROMOTIONAL.filter((pattern) => pattern.test(program.summary)).map((pattern) => `${program.key}: ${pattern}`),
    );
    expect(found).toEqual([]);
  });

  it("state the SS4A applicants, grant types and match from the FY 2026 NOFO", () => {
    expect(ss4a.summary).toContain("Planning and Demonstration Grants");
    expect(ss4a.summary).toContain("Implementation Grants");
    expect(ss4a.summary).toContain(
      "metropolitan planning organizations, political subdivisions of a state or territory (such as cities, towns and counties), federally recognized Tribal governments and multijurisdictional groups of these may apply; states and territories may not",
    );
    expect(ss4a.summary).toContain("The federal share may not exceed 80 percent, so the local match is at least 20 percent");
    expect(ss4a.summary).toContain("Tribal Transportation Program funds as match");
  });
});

// Agency pages read December 28, 2026. FHWA describes the safety fund and
// recent awards, and separates the two HPP cases. FTA lists recipients,
// activities and match for the competitive program. No open call is inferred.
describe("federal programs for tribes", () => {
  it.each([
    ["ttpsf", "https://highways.dot.gov/federal-lands/tribal/safety/funds"],
    ["tribal-hpp", "https://highways.dot.gov/federal-lands/tribal/tribal-hpp-program"],
    ["fta-tribal-transit", "https://www.transit.dot.gov/tribal-transit"],
  ])("cites the agency and identifies the starter sections for %s", (key, url) => {
    const program = usFederalPrograms.programs.find((entry) => entry.key === key)!;
    expect(program).toMatchObject({ level: "federal", url, factsReadOn: "2026-12-28", factsSource: { url } });
    expect(program.name).toContain("Tribal");
    expect([program.summary, program.matchRequirement, program.cycleNote].join(" ")).not.toMatch(/\$|\b20\d{2}\b/);
    const sections = program.applicationSections!.map((section) => ({ source: "catalog", section_key: section.key }));
    expect(identifySeededCatalogKey(sections)).toBe(key);
  });

  it("keeps each program's applicants, purpose and match distinct", () => {
    const find = (key: string) => usFederalPrograms.programs.find((program) => program.key === key)!;
    expect(find("ttpsf").typicalApplicants).toContain("Federally recognized");
    expect(find("ttpsf").summary).toContain("deaths and serious injuries");
    expect(find("tribal-hpp").summary).toContain("annual Tribal Transportation Program allocation");
    expect(find("tribal-hpp").summary).toContain("national inventory of Tribal transportation facilities");
    expect(find("fta-tribal-transit").typicalApplicants).toContain("Alaska Native");
    expect(find("fta-tribal-transit").summary).toContain("rural");
    expect(find("fta-tribal-transit").matchRequirement).toContain("No local match required");
  });
});
