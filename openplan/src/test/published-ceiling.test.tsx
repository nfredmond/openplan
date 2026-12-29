import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  publishedValidationCeiling,
  worstPublishedRecord,
  PUBLISHED_VALIDATION_RECORDS,
} from "@/lib/examples/published-ceiling";
import {
  NEVADA_COUNTY_MAX_APE_PERCENT,
  NEVADA_COUNTY_RUN_CONTEXT,
  NEVADA_COUNTY_SCREENING_GATE,
} from "@/lib/examples/nevada-county-2026-03-24";
import LegalPage from "@/app/(public)/legal/page";
import PublicLandingPage from "@/app/(public)/page";

/**
 * The August 4 decision requires Legal to derive the maximum from published
 * examples alone. A public page must never aggregate tenant validation data
 * or imply that another run will stay within the observed maximum.
 */

describe("published validation ceiling", () => {
  it("keeps the source, engine and status with the largest observed error", () => {
    const examples = [
      { label: "a", runDate: "2026-01-01", maxApePercent: 12.5, engine: "Method A", countsSource: "East", status: "Draft" },
      { label: "b", runDate: "2026-02-01", maxApePercent: 300.1, engine: "Method B", countsSource: "West", status: "Prototype" },
      { label: "c", runDate: "2026-03-01", maxApePercent: 55, engine: "Method C", countsSource: "North", status: "Unassessed" },
    ];
    const expected = { ...examples[1] };
    expect(worstPublishedRecord(examples)).toEqual(expected);
    expect(worstPublishedRecord([...examples].reverse())).toEqual(expected);
    expect(() => worstPublishedRecord([])).toThrow(/cannot state a ceiling/);
  });

  it("today's ceiling is the Nevada County figure, dated", () => {
    const ceiling = publishedValidationCeiling();
    expect(ceiling.maxApePercent).toBe(NEVADA_COUNTY_MAX_APE_PERCENT);
    expect(ceiling.runDate).toBe("2026-03-24");
    expect(PUBLISHED_VALIDATION_RECORDS.length).toBeGreaterThan(0);
  });

  it("/legal bounds the computed error to its source, date, sample and prototype status", () => {
    const { container } = render(<LegalPage />);
    const ceiling = publishedValidationCeiling();
    const sentence = screen.getByText(/maximum absolute percent error of/i);
    for (const fact of [`${ceiling.maxApePercent}%`, ceiling.label, ceiling.runDate, NEVADA_COUNTY_RUN_CONTEXT.engine,
      NEVADA_COUNTY_RUN_CONTEXT.countsSource, NEVADA_COUNTY_SCREENING_GATE.statusLabel, "sets no error bound"]) {
      expect(sentence.textContent).toContain(fact);
    }
    expect(container).toHaveTextContent(/not established nationwide accuracy for AequilibraE or ActivitySim/);
    expect(container).toHaveTextContent(/agreement between the two models does not establish accuracy/i);
    expect(container).toHaveTextContent(/professional review alone cannot establish accuracy/i);
    expect(container).not.toHaveTextContent(/documented error envelope|suitable for screening-grade comparison/i);
  });

  it("describes an operator review and source limits without guaranteeing human review or nationwide coverage", () => {
    const { container } = render(<PublicLandingPage />);
    expect(container).toHaveTextContent(/approve or withhold/);
    expect(container).toHaveTextContent(/coverage varies by source and place/i);
    expect(container).toHaveTextContent(/missing data do not mean/i);
    expect(container).toHaveTextContent(/cannot establish a forecast, an engineering design or an environmental review finding/);
    // The first page a planner in any state reads names no one state's law or agency type.
    expect(container).not.toHaveTextContent(/CEQA|RTPA/);
    expect(container).not.toHaveTextContent(/person reading it first|good for comparing options, setting priorities/i);
  });

  it("takes the displayed maximum from the published record", () => {
    // If a new example ships with a worse figure, every surface must follow
    // the computation. A page that hardcodes the number would keep telling
    // the public the old ceiling.
    const pages = [
      path.join(process.cwd(), "src", "app", "(public)", "legal", "page.tsx"),
      path.join(process.cwd(), "src", "app", "(public)", "page.tsx"),
      path.join(process.cwd(), "src", "lib", "examples", "published-ceiling.ts"),
      path.join(process.cwd(), "src", "app", "(public)", "examples", "page.tsx"),
    ];
    for (const page of pages) {
      expect(
        readFileSync(page, "utf8").includes(String(publishedValidationCeiling().maxApePercent)),
        `${path.relative(process.cwd(), page)} restates the ceiling as a literal`
      ).toBe(false);
    }
    // ...while the fixture, the single source, still carries it.
    const fixture = readFileSync(
      path.join(process.cwd(), "src", "lib", "examples", "nevada-county-2026-03-24.ts"),
      "utf8"
    );
    expect(fixture).toContain("NEVADA_COUNTY_MAX_APE_PERCENT = 237.62");
  });
});
