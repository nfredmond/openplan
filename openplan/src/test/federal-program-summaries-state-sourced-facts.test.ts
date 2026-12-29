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

// Agency pages opened and read December 28, 2026 Pacific time.
// FHWA, "Tribal Transportation Program Safety Fund (TTPSF)": safety issues
// "identified by federally recognized Indian tribes through a competitive,
// discretionary program"; projects "whose outcomes will reduce fatal and serious
// injuries in transportation related incidents"; awards that "support safety
// planning, infrastructure safety improvements, data analysis, and roadway
// departure prevention". The page states no match.
// FHWA, "Tribal HPP Program": "An Indian Tribe or governmental subdivision of an
// Indian Tribe whose annual allocation of funding under the Tribal
// Transportation Program is insufficient to complete the highest priority
// project", or "Any Indian Tribe that has an emergency or disaster with respect
// to a transportation facility included on the national inventory of Tribal
// transportation facilities". Applications go "to your FHWA or BIA Point of
// Contact". The scoring matrix has a row "Percentage of Project matched by
// other funds" that gives 0 points for "No other funds".
// The page leaves out two things the law it names states (note to 23 U.S.C.
// 202, Pub. L. 112-141 section 1123 as amended, read the same day in the
// U.S. Code on govinfo.gov): (b)(2)(B)(i), a governmental subdivision "that is
// authorized to administer the funding of the Indian tribe", and (h)(3)(B),
// "the Federal share of the cost of a project shall be 100 percent." The note
// does not define "Indian tribe" and neither it nor the page says "federally
// recognized", so the entry does not add those words.
// FTA, "Tribal Transit Competitive Program (Section 5311(c)(2)(A))": "Eligible
// recipients include federally recognized American Indian or Alaska Native
// tribes"; funds go "to tribes located in rural areas"; "capital, operating,
// planning, and administrative expenses"; "No local match is required for the
// tribal transit competitive program, but FTA does permit a tribe to
// voluntarily provide match". The match is the page's statement about the
// current program, so the entry attributes it and asks the reader to verify.
// No open call, due date, funding year or amount is repeated.
describe("federal programs for Tribes", () => {
  const find = (key: string) => usFederalPrograms.programs.find((program) => program.key === key)!;
  const TRIBAL_KEYS = ["ttpsf", "tribal-hpp", "fta-tribal-transit"];

  it.each([
    ["ttpsf", "https://highways.dot.gov/federal-lands/tribal/safety/funds"],
    ["tribal-hpp", "https://highways.dot.gov/federal-lands/tribal/tribal-hpp-program"],
    ["fta-tribal-transit", "https://www.transit.dot.gov/tribal-transit"],
  ])("cites the agency and identifies the starter sections for %s", (key, url) => {
    const program = find(key);
    expect(program).toMatchObject({ level: "federal", url, factsReadOn: "2026-12-28", factsSource: { url } });
    expect(program.name).toContain("Tribal");
    expect([program.summary, program.matchRequirement, program.cycleNote].join(" ")).not.toMatch(/\$|\b20\d{2}\b/);
    const sections = program.applicationSections!.map((section) => ({ source: "catalog", section_key: section.key }));
    expect(identifySeededCatalogKey(sections)).toBe(key);
  });

  it("keeps each program's applicants, purpose and match distinct", () => {
    expect(find("ttpsf").typicalApplicants).toBe("Federally recognized Tribes");
    expect(find("ttpsf").summary).toContain("deaths and serious injuries");
    expect(find("ttpsf").matchRequirement).toBe("Verify any match requirement with FHWA.");
    expect(find("tribal-hpp").summary).toContain("annual Tribal Transportation Program allocation");
    expect(find("tribal-hpp").summary).toContain("national inventory of Tribal transportation facilities");
    expect(find("fta-tribal-transit").typicalApplicants).toBe("Federally recognized American Indian or Alaska Native Tribes");
    expect(find("fta-tribal-transit").summary).toContain("rural");
  });

  it("lets a Tribe's subdivision apply for Tribal HPP only when it is authorized to administer the Tribe's funds", () => {
    const hpp = find("tribal-hpp");
    const condition = "authorized to administer";
    expect(hpp.typicalApplicants).toContain(`governmental subdivisions of a Tribe ${condition} its Tribal Transportation Program funds`);
    expect(hpp.summary).toContain(`only if it is ${condition} the Tribe's Tribal Transportation Program funds`);
    // Every mention of a subdivision carries the condition in the same sentence.
    for (const text of [hpp.typicalApplicants, hpp.summary]) {
      for (const sentence of text.split(/(?<=\.)\s+/).filter((part) => /subdivision/i.test(part))) expect(sentence).toContain(condition);
    }
    // The page and the note name no recognition test for this program.
    expect([hpp.typicalApplicants, hpp.summary].join(" ")).not.toMatch(/federally recognized/i);
  });

  it("says Tribal HPP needs no match and that other funds only raise the score", () => {
    const match = find("tribal-hpp").matchRequirement;
    expect(match).toContain("No match is required.");
    expect(match).toContain("Federal share at 100 percent");
    expect(match).toContain("scoring gives points for the share other funds cover");
    expect(match).toMatch(/Verify with your FHWA or BIA contact\.$/);
  });

  it("attributes the transit program's match to FTA's page and asks the reader to verify it", () => {
    const match = find("fta-tribal-transit").matchRequirement;
    expect(match).toContain("FTA's program page lists no local match for the competitive program.");
    expect(match).toMatch(/Verify in the current notice\.$/);
  });

  it("writes Tribe and Tribal with a capital in every line a planner reads", () => {
    for (const key of TRIBAL_KEYS) {
      const program = find(key);
      const text = [
        program.name, program.typicalApplicants, program.summary, program.matchRequirement, program.cycleNote,
        ...program.eligibleProjectTypes,
        ...program.applicationSections!.flatMap((section) => [section.title, section.guidance]),
        ...program.requiredAttachments!.flatMap((attachment) => [attachment.title, attachment.guidance]),
      ].join(" ");
      expect(text, key).not.toMatch(/\btrib(e|es|al)\b/);
      expect(text, key).not.toMatch(/\bIndian trib/i);
    }
  });
});
