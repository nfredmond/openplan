import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  buildPacketSafetyEvidence,
  PROJECT_SAFETY_SECTION_KEY,
  PROJECT_SAFETY_SECTION_TITLE,
} from "@/lib/reports/safety-evidence-section";
import { buildReportHtml, type ReportGenerationData } from "@/lib/reports/html";
import {
  buildProjectStageGateSnapshot,
  buildProjectStageGateSummary,
} from "@/lib/stage-gates/summary";
import type { SafetyCrashEvidence } from "@/lib/safety/crash-evidence";
import { seriousInjuryAvailabilityForRecord } from "@/lib/safety/serious-injury-availability";

/**
 * A PROJECT'S PACKET MUST CARRY THE CRASH EVIDENCE ATTACHED TO IT.
 *
 * WHERE THIS CAME FROM. A tester attached real crash data to a project, named
 * the project "Safety Study", regenerated the Board/Binder packet, and got a
 * document with ZERO safety content. The generator pulled records, funding and
 * governance and never asked the safety module anything. A board member reading
 * only the PDF could not see that any crash work had been done at all.
 *
 * WHAT IS ASSERTED HERE is not that a section exists — that would pass with an
 * empty box. It is that the numbers arrive WITH the things that make them
 * defensible, and that the four ways of being absent stay distinguishable:
 *
 *   - a source that cannot separate serious injuries yields no KSI figure, and
 *     says why, rather than printing 0;
 *   - counts that could not be read say so, rather than printing 0;
 *   - a truncated retrieval says every figure is a FLOOR;
 *   - collisions with no coordinates are named, because quoting the mapped
 *     count as the total understates the problem being funded.
 *
 * Zero is the most flattering reading of every one of those, and the least
 * defensible in a document a board signs.
 */
function evidence(overrides: Partial<SafetyCrashEvidence> = {}): SafetyCrashEvidence {
  return {
    ingestId: "ing-1",
    projectId: "p1",
    status: "succeeded",
    severityCompleteness: "kabco_full",
    truncated: false,
    sourceLabel: "Example crash source",
    attribution: "Example agency",
    years: [2022, 2023],
    severityCounts: { fatal: 4, severe_injury: 11, injury: 200, pdo: 90, unknown: 6 },
    roleCounts: null,
    ksi: 15,
    unclassifiedCount: 6,
    reportedTotal: 311,
    mappedTotal: 300,
    dimensionCoverage: null,
    citationText: "Example crash source (2022, 2023).",
    caveats: ["Counts come from the source's own records."],
    narrativeCaveat: "Screening-grade: reported collisions, not a safety analysis.",
    publishedThrough: null,
    publishedThroughProvenance: null,
    // The overrides were once accepted and never applied, which made every case
    // below silently test the base object. A fixture helper that ignores its
    // argument is a vacuous test generator.
    ...overrides,
  } as SafetyCrashEvidence;
}

describe("a safety project's packet carries its crashes", () => {
  it("has a stable section key the packet can order and a board can be pointed at", () => {
    expect(PROJECT_SAFETY_SECTION_KEY).toBe("project_safety_evidence");
  });

  it("tells a project with no crash data apart from one whose read failed", () => {
    // Two different sentences, because they mean different things to somebody
    // deciding whether the packet is complete.
    expect(buildPacketSafetyEvidence([]).kind).toBe("none");
    expect(buildPacketSafetyEvidence(null).kind).toBe("unreadable");
  });

  it("carries the figures with the caveats that qualify them", () => {
    const built = buildPacketSafetyEvidence([evidence()]);
    expect(built.kind).toBe("present");
    if (built.kind !== "present") return;
    const [acquisition] = built.acquisitions;

    const ksi = acquisition.figures.find((f) => /fatal or serious-injury crashes/i.test(f.label));
    expect(ksi?.value).toBe(15);
    expect(acquisition.figures.some((f) => /killed or seriously injured/i.test(f.label))).toBe(false);
    expect(acquisition.caveats.length).toBeGreaterThan(0);
    expect(acquisition.citation).toContain("Example crash source");
  });

  it("carries an exact publication cutoff and provenance into the rendered packet", () => {
    const item = evidence({
      publishedThrough: "2023-12-31",
      publishedThroughProvenance: {
        sourceUrl: "https://www.nhtsa.gov/final-annual-file",
        label: "NHTSA final annual release",
      },
    });
    const built = buildPacketSafetyEvidence([item]);
    if (built.kind !== "present") throw new Error("expected present");
    expect(built.acquisitions[0]).toMatchObject({
      publishedThrough: "2023-12-31",
      publishedThroughSourceUrl: "https://www.nhtsa.gov/final-annual-file",
    });

  });

  it("prints no KSI figure when the source cannot separate serious injuries", () => {
    // A CCRS acquisition whose injured-person join did not run.
    const seriousInjury = seriousInjuryAvailabilityForRecord({ sourceId: "ccrs-ca", severityCompleteness: "fatal_injury_only" });
    const built = buildPacketSafetyEvidence([evidence({ ksi: null, severityCompleteness: "fatal_injury_only", seriousInjury })]);
    if (built.kind !== "present") throw new Error("expected present");
    const ksi = built.acquisitions[0].figures.find((f) => /fatal or serious-injury crashes/i.test(f.label));
    expect(ksi?.value).toBeNull();
    // The reason travels with the absence — a blank cell teaches nobody.
    expect(ksi?.absentBecause).toMatch(/were not joined for these crashes/i);
  });

  it("says a separable count that is missing could not be read, not that the source cannot separate it", () => {
    // Before 2026-11-02 this case printed "This source does not separate ...",
    // a false statement about a source that does.
    const built = buildPacketSafetyEvidence([evidence({ ksi: null })]);
    if (built.kind !== "present") throw new Error("expected present");
    const ksi = built.acquisitions[0].figures.find((f) => /fatal or serious-injury crashes/i.test(f.label));
    expect(ksi?.value).toBeNull();
    expect(ksi?.absentBecause).toBe("The severity breakdown could not be read.");
  });

  it("prints no severity numbers when the counts could not be read", () => {
    const built = buildPacketSafetyEvidence([evidence({ severityCounts: null, unclassifiedCount: null })]);
    if (built.kind !== "present") throw new Error("expected present");
    const fatal = built.acquisitions[0].figures.find((f) => f.label === "Fatal crashes");
    expect(fatal?.value).toBeNull();
    expect(fatal?.absentBecause).toMatch(/could not be read/i);
  });

  it.each(["fatal_only", "fatal_injury_only", "", "unknown"])("does not print unsupported serious-injury figures for %s", (severityCompleteness) => {
    const built = buildPacketSafetyEvidence([evidence({ severityCompleteness })]);
    if (built.kind !== "present") throw new Error("expected present");
    for (const label of ["Serious-injury crashes", "Fatal or serious-injury crashes"]) {
      const figure = built.acquisitions[0].figures.find(item => item.label === label);
      expect(figure?.value).toBeNull();
      expect(figure?.absentBecause).toMatch(/serious injur/i);
      expect(figure?.absentBecause).toMatch(/cannot be (?:derived|formed)|not zero/i);
    }
    expect(built.acquisitions[0].figures.find(item => item.label === "Fatal crashes")?.value).toBe(4);
  });

  it("says the figures are a floor when the retrieval was truncated", () => {
    const built = buildPacketSafetyEvidence([evidence({ truncated: true })]);
    if (built.kind !== "present") throw new Error("expected present");
    expect(built.acquisitions[0].caveats.join(" ")).toMatch(/floor/i);
  });

  it("names the collisions that could not be placed on a map", () => {
    const built = buildPacketSafetyEvidence([evidence({ reportedTotal: 311, mappedTotal: 300 })]);
    if (built.kind !== "present") throw new Error("expected present");
    const said = built.acquisitions[0].caveats.join(" ");
    expect(said).toMatch(/11 reported collisions carried no coordinates/i);
  });

  it("does not invent that gap when every collision was mapped", () => {
    const built = buildPacketSafetyEvidence([evidence({ reportedTotal: 300, mappedTotal: 300 })]);
    if (built.kind !== "present") throw new Error("expected present");
    expect(built.acquisitions[0].caveats.join(" ")).not.toMatch(/carried no coordinates/i);
  });

  /**
   * THE BUILDER BEING RIGHT IS NOT THE PACKET BEING RIGHT.
   *
   * Everything above tests a pure function. Removing the section's renderer
   * from `html.ts` entirely left all of it green — 48 tests passing while the
   * packet printed no safety content at all, which is the exact defect this
   * file exists for. These render the real document.
   */
  describe("and the generated packet actually prints it", () => {
    function packetData(safetyEvidence: ReportGenerationData["safetyEvidence"]): ReportGenerationData {
      return {
        report: {
          id: "r1",
          title: "Safety Study Board Packet",
          summary: null,
          report_type: "board_packet",
          created_at: "2026-08-01T00:00:00.000Z",
        },
        workspace: { id: "ws-1", name: "Test Workspace" },
        project: {
          id: "p1",
          name: "Safety Study",
          summary: null,
          status: "active",
          plan_type: "corridor_plan",
          delivery_phase: "analysis",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-08-01T00:00:00.000Z",
        },
        runs: [],
        sections: [
          {
            id: "s1",
            section_key: PROJECT_SAFETY_SECTION_KEY,
            title: PROJECT_SAFETY_SECTION_TITLE,
            enabled: true,
            sort_order: 0,
            config_json: {},
          },
        ],
        deliverables: [],
        risks: [],
        issues: [],
        decisions: [],
        meetings: [],
        engagement: null,
        scenarioSetLinks: [],
        projectFundingSnapshot: null,
        projectRecordsSnapshot: {
          deliverables: { count: 0, latestTitle: null, latestAt: null },
          risks: { count: 0, latestTitle: null, latestAt: null },
          issues: { count: 0, latestTitle: null, latestAt: null },
          decisions: { count: 0, latestTitle: null, latestAt: null },
          meetings: { count: 0, latestTitle: null, latestAt: null },
        },
        stageGateSnapshot: buildProjectStageGateSnapshot(
          buildProjectStageGateSummary([], { templateId: "ca_stage_gates_v0_1" })
        ),
        modelingEvidence: [],
        safetyEvidence,
      } as unknown as ReportGenerationData;
    }

    it("prints the figures and the caveats into the document", () => {
      const html = buildReportHtml(packetData([evidence()]));
      expect(html).toContain("Example crash source");
      expect(html).toContain("311"); // reported total
      expect(html).toContain("15"); // KSI
      // The caveat is IN the packet, not left on a screen nobody prints.
      expect(html).toMatch(/carried no coordinates/i);
    });

    it("prints the exact crash-source cutoff and its provenance", () => {
      const html = buildReportHtml(packetData([evidence({
        publishedThrough: "2023-12-31",
        publishedThroughProvenance: {
          sourceUrl: "https://www.nhtsa.gov/final-annual-file",
          label: "NHTSA final annual release",
        },
      })]));
      expect(html).toContain("Source publication cutoff: 2023-12-31");
      expect(html).toContain("NHTSA final annual release");
      expect(html).toContain("https://www.nhtsa.gov/final-annual-file");
    });

    it("prints a legacy resource update as metadata, never as coverage", () => {
      const html = buildReportHtml(packetData([evidence({
        publishedThrough: "2026-09-05",
        publishedThroughProvenance: {
          basis: "source_metadata",
          label: "Yearly resource last-modified metadata",
          sourceUrl: "https://example.org/crash-files",
        },
      })]));
      expect(html).toContain("Recorded file update: 2026-09-05");
      expect(html).toContain("not a crash-coverage cutoff");
      expect(html).toContain("https://example.org/crash-files");
      expect(html).not.toContain("Source publication cutoff: 2026-09-05");
    });

    it("prints the sourced project estimate without calling it the management budget", () => {
      const base = packetData([evidence()]);
      const html = buildReportHtml({
        ...base,
        project: {
          ...base.project,
          estimated_cost_amount: "999999999999999.99",
          estimated_cost_currency: "CAD",
          estimated_cost_basis_year: 2026,
          estimated_cost_source_document_id: "doc-1",
          estimated_cost_source_title: "projects.csv",
        },
      });
      expect(html).toContain("CAD");
      expect(html).toContain("999,999,999,999,999.99");
      expect(html).toContain("Price year 2026");
      expect(html).toContain("Source: projects.csv");
      expect(html).toContain("separate from the project-management budget");
    });

    it("reads an imported cost source by its recorded id and workspace, without requiring a one-project attachment", () => {
      const route = readFileSync("src/app/api/reports/[reportId]/generate/route.ts", "utf8");
      const sourceRead = route.slice(
        route.indexOf("The recorded FK is the source of this estimate"),
        route.indexOf("const sourceFailure", route.indexOf("The recorded FK is the source of this estimate")),
      );
      expect(sourceRead).toContain('.eq("id", projectRow.estimated_cost_source_document_id)');
      expect(sourceRead).toContain('.eq("workspace_id", report.workspace_id)');
      expect(sourceRead).not.toContain('.eq("project_id", projectRow.id)');
    });

    it("prints ranked project KSI concentrations with screening limits", () => {
      const html = buildReportHtml({
        ...packetData([evidence()]),
        safetyKsiConcentrations: [{
          rank: 1,
          longitude: -121.061,
          latitude: 39.219,
          crashCount: 7,
          fatalCrashCount: 2,
          seriousInjuryCrashCount: 5,
          radiusMeters: 150,
          roadIdentity: {
            status: "matched",
            name: "State Route 49",
            sourceId: "us-census-tiger-line-cache",
            sourceLabel: "U.S. Census TIGER/Line roads",
            vintage: "2025",
            matchQuality: "high",
            distanceMeters: 9,
          },
        }],
        safetyRoadContext: [{
          id: "road-1",
          name: "State Route 49",
          geometry: {
            type: "LineString",
            coordinates: [[-121.061, 39.218], [-121.061, 39.222]],
          },
          sourceId: "us-census-tiger-line-cache",
          sourceLabel: "U.S. Census TIGER/Line roads",
          vintage: "2025",
        }],
      });

      expect(html).toContain("Highest concentrations of killed or seriously injured (KSI) crashes");
      expect(html).toContain("7 KSI crashes");
      expect(html).toContain("screening locations, not named intersections");
      expect(html).toContain("Nearest named road: <strong>State Route 49</strong>");
      expect(html).toContain("Printable street context");
      expect(html).toContain("Local street context");
      expect(html).toContain("<p>Local latitude-adjusted drawing; distances are approximate, not survey-grade.");
      expect(html).toContain("no paid or live tile service was used");
    });

    it.each(["fatal_only", "fatal_injury_only", "", "unknown"])("withholds packet rankings if any acquisition has %s coverage", (severityCompleteness) => {
      const html = buildReportHtml({
        ...packetData([evidence(), evidence({ ingestId: "partial", severityCompleteness })]),
        safetyKsiConcentrations: [{ rank: 1, longitude: -123.21, latitude: 39.15,
          crashCount: 7, fatalCrashCount: 7, seriousInjuryCrashCount: 0, radiusMeters: 150 }],
        safetyKsiEquityTracts: [{ rank: 1, geoid: "fixture", tractName: "Fixture tract",
          ksiCrashCount: 7, fatalCrashCount: 7, seriousInjuryCrashCount: 0,
          population: 3500, ksiPer100k: 200, pctPoverty: 24, pctNonwhite: 61,
          pctZeroVehicle: 9, areaMedianPctPoverty: 16, areaMedianPctNonwhite: 48,
          areaMedianPctZeroVehicle: 7 }],
        safetyRoadContext: [{ id: "road", name: "Fixture Road", geometry: { type: "LineString",
          coordinates: [[-123.21, 39.14], [-123.21, 39.16]] },
          sourceId: "osm-network-cache", sourceLabel: "Fixture roads", vintage: "2023" }],
      });
      expect(html).toContain("Rankings of killed or seriously injured (KSI) crashes and community burden are withheld");
      expect(html).not.toContain("7 KSI crashes");
      expect(html).not.toContain("0 serious injury");
      expect(html).not.toContain("Red points are ranked KSI concentration centers");
      expect(html).not.toContain("No pair of mapped fatal or serious-injury");
    });

    it("uses retained source capability when an imported project's ISO stamp is absent", () => {
      const route = readFileSync("src/app/api/reports/[reportId]/generate/route.ts", "utf8");
      expect(route).toContain("retainedCrashRoadProvider(ingests, selectedSafetyIngestIds)");
      expect(route).not.toContain("resolveCrashSources(");
      expect(route).not.toContain('projectRow.place_country_code === "US"');
    });

    it("prints tract-level community context with its non-causal limit", () => {
      const html = buildReportHtml({
        ...packetData([evidence()]),
        safetyKsiEquityTracts: [{
          rank: 1,
          geoid: "06019000100",
          tractName: "Census Tract 1",
          ksiCrashCount: 7,
          fatalCrashCount: 2,
          seriousInjuryCrashCount: 5,
          population: 3500,
          ksiPer100k: 200,
          pctPoverty: 24,
          pctNonwhite: 61,
          pctZeroVehicle: 9,
          areaMedianPctPoverty: 16,
          areaMedianPctNonwhite: 48,
          areaMedianPctZeroVehicle: 7,
        }],
        safetyKsiEquityDemographicSource: { label: "U.S. Census ACS 5-year", vintage: "2023" },
      });

      expect(html).toContain("Community burden screen");
      expect(html).toContain("poverty 24.0% vs area median 16.0%");
      expect(html).toContain("not a causal, protected-class, or legal disparity finding");
    });

    it("says why a figure is absent instead of printing a zero", () => {
      const html = buildReportHtml(packetData([evidence({ ksi: null, severityCompleteness: "fatal_injury_only" })]));
      expect(html).toMatch(/does not establish separately counted suspected serious injuries/i);
    });

    it("distinguishes an empty packet selection from a failed read without denying project evidence", () => {
      const html = buildReportHtml(packetData([]));
      expect(html).toContain("This report includes no crash data.");
      expect(html).toContain("This does not establish whether the project has crash data or whether collisions occurred.");
      expect(html).not.toContain("No crash data is attached to this project.");
      expect(html).not.toContain("none have been retrieved");
      expect(buildReportHtml(packetData(null))).toMatch(/could not be read/i);
    });

    it("withholds a contradictory legacy run summary while preserving its separate source record", () => {
      const base = packetData([evidence()]);
      const html = buildReportHtml({
        ...base,
        sections: [{
          id: "run-section",
          section_key: "run_summaries",
          title: "Run summaries",
          enabled: true,
          sort_order: 0,
          config_json: {},
        }],
        runs: [{
          id: "legacy-run",
          title: "Earlier corridor screen",
          query_text: "Screen the corridor",
          summary_text: "No crash figures were estimated. Overall: 32/100 (confidence: medium).",
          ai_interpretation: null,
          metrics: {
            overallScore: 32,
            safetyScore: 40,
            confidence: "medium",
            dataQuality: { censusAvailable: true, transitDataAvailable: true, crashDataAvailable: false },
            sourceSnapshots: { crashes: { source: "fars-estimate" } },
          },
          created_at: "2026-01-01T00:00:00.000Z",
        }],
      });

      expect(html).toContain("Saved run summary withheld");
      expect(html).not.toContain("Overall: 32/100");
      expect(html).not.toContain("No crash figures were estimated");
      expect(html).toContain("Crash Safety Data");
      expect(html).toContain("belongs to this linked analysis run");
      expect(html).toContain("Reported collisions");
    });
  });
});
