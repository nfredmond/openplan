/**
 * The plan's project list as a spreadsheet file.
 *
 * One row per project, in the order a plan presents them. A project with no
 * cost has an empty cost cell, never 0, because a spreadsheet adds a zero as a
 * price. A name that starts with `=` opens as text, not as a formula.
 */
import { describe, expect, it } from "vitest";
import { normalizeRtpLinkedProjects, type RtpExportLinkedProject } from "@/lib/rtp/export";
import type { TranscriptionRecord } from "@/lib/rtp/extraction/display";
import { buildRtpFiscalConstraint, type RtpFiscalConstraintSummary } from "@/lib/rtp/fiscal-constraint";
import {
  buildRtpProjectListCsv,
  RTP_PROJECT_LIST_CSV_COLUMNS,
  RTP_PROJECT_LIST_CSV_SOURCE_UNREAD,
  rtpProjectListCsvFilename,
} from "@/lib/rtp/project-list-csv";

const BANDS = [
  { id: "near", label: "Near term", startYear: 2027, endYear: 2032 },
  { id: "mid", label: "Mid term", startYear: 2033, endYear: 2040 },
  { id: "long", label: "Long term", startYear: 2041, endYear: 2050 },
];

function link(
  id: string,
  name: string,
  fields: Partial<RtpExportLinkedProject> = {}
): RtpExportLinkedProject {
  return {
    id,
    project_id: `project-${id}`,
    portfolio_role: "constrained",
    priority_rationale: null,
    horizon_band_id: "near",
    estimated_cost: null,
    cost_basis_year: null,
    projects: { id: `project-${id}`, name, status: "active", delivery_phase: null, summary: null },
    ...fields,
  };
}

const LINKS = [
  // Newest first, as the database returns them: the file must not keep this order.
  link("e", "Ridge Road bridge", { horizon_band_id: "long", portfolio_role: "illustrative", estimated_cost: 4500000.5, cost_basis_year: 2026 }),
  link("d", "No period yet", { horizon_band_id: null, estimated_cost: "250000", cost_basis_year: 2025 }),
  link("c", "=SUM(A1)", { horizon_band_id: "mid", estimated_cost: "12000000", cost_basis_year: 2026, priority_rationale: 'Closes a gap, "the last mile"' }),
  // Unpriced, with a price year that must not print beside an empty cost.
  link("b", "Élan Avenue sidewalks", { estimated_cost: null, cost_basis_year: 2026 }),
  link("a", "Main Street safety", { estimated_cost: "0", portfolio_role: "candidate" }),
];

const CITED: TranscriptionRecord = {
  candidateId: "candidate-1",
  kbDocumentId: null,
  documentTitle: "2022 adopted plan",
  page: 44,
  quote: "Bridge replacement $12,000,000",
  divergentFields: [],
};

function build(options: { transcriptions?: Record<string, TranscriptionRecord> | null; links?: RtpExportLinkedProject[]; fiscalConstraint?: RtpFiscalConstraintSummary } = {}) {
  return buildRtpProjectListCsv({
    cycle: { title: "2050 Regional Plan — Draft" } as never,
    linkedProjects: normalizeRtpLinkedProjects(options.links ?? LINKS),
    options: {
      horizonBands: [...BANDS].reverse(),
      fiscalConstraint: options.fiscalConstraint ?? null,
      transcriptions: options.transcriptions === undefined ? {} : options.transcriptions,
      calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" },
    },
  });
}

/** Parse RFC 4180 text into rows of cells. */
function parse(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\r" && csv[index + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; index += 1; }
    else cell += char;
  }
  return rows;
}

describe("buildRtpProjectListCsv", () => {
  it("writes a header and one row per linked project", () => {
    const csv = build();
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const rows = parse(csv.slice(1));
    expect(rows[0]).toEqual([...RTP_PROJECT_LIST_CSV_COLUMNS]);
    expect(rows).toHaveLength(LINKS.length + 1);
    for (const row of rows) expect(row).toHaveLength(RTP_PROJECT_LIST_CSV_COLUMNS.length);
  });

  it("orders rows by period, then list, with a project in no period last", () => {
    const rows = parse(build().slice(1)).slice(1);
    expect(rows.map((row) => [row[0], row[1], row[2], row[3]])).toEqual([
      ["Near term", "2027-2032", "Constrained", "Élan Avenue sidewalks"],
      ["Near term", "2027-2032", "Candidate", "Main Street safety"],
      ["Mid term", "2033-2040", "Constrained", "'=SUM(A1)"],
      ["Long term", "2041-2050", "Illustrative", "Ridge Road bridge"],
      ["No period assigned", "", "Constrained", "No period yet"],
    ]);
  });

  it("leaves an unpriced cost empty, never 0, and prints no price year beside it", () => {
    const [unpriced, zero] = parse(build().slice(1)).slice(1);
    expect(unpriced[3]).toBe("Élan Avenue sidewalks");
    expect(unpriced[5]).toBe("");
    expect(unpriced[6]).toBe("");
    // A cost of zero that somebody recorded is a cost, and stays one.
    expect(zero[5]).toBe("0");
  });

  it("writes a stored cost as a bare number a spreadsheet can add", () => {
    const csv = build();
    expect(csv).toContain(",Active,12000000,2026,");
    expect(csv).toContain(",Active,4500000.5,2026,");
    const rows = parse(csv.slice(1)).slice(1);
    expect(rows.filter((row) => row[5] !== "").map((row) => Number(row[5]))).toEqual([0, 12000000, 4500000.5, 250000]);
  });

  it("neutralizes a name that would run as a formula, and quotes text with commas and quotes", () => {
    const csv = build();
    expect(csv).toContain(",'=SUM(A1),");
    expect(csv).not.toContain(",=SUM(A1),");
    expect(csv).toContain('"Closes a gap, ""the last mile"""');
  });

  it("prints where a copied cost came from, nothing for a typed one, and says when sources could not be read", () => {
    const cited = parse(build({ transcriptions: { c: CITED } }).slice(1)).slice(1);
    const source = cited.find((row) => row[3] === "'=SUM(A1)")![7];
    expect(source).toContain("2022 adopted plan");
    expect(source).toContain("44");
    expect(source).toContain("Bridge replacement $12,000,000");
    expect(cited.find((row) => row[3] === "Ridge Road bridge")![7]).toBe("");

    const unread = parse(build({ transcriptions: null }).slice(1)).slice(1);
    expect(unread.find((row) => row[3] === "Ridge Road bridge")![7]).toBe(RTP_PROJECT_LIST_CSV_SOURCE_UNREAD);
    // No cost, so there is no source to be missing.
    expect(unread.find((row) => row[3] === "Élan Avenue sidewalks")![7]).toBe("");
  });

  it("notes a cost the plan's comparison leaves out, and nothing beside the others", () => {
    const fiscalConstraint = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026, annualInflationRate: 0.03, lines: [],
      bands: BANDS.map((band, sortOrder) => ({ ...band, sortOrder, escalationTargetYear: null, costEstimateBasis: "itemized" as const })),
      projects: [{ linkId: "c", projectId: "c", projectName: "C", portfolioRole: "constrained", horizonBandId: "mid", estimatedCost: 5, costBasisYear: 2040 },
        { linkId: "b", projectId: "b", projectName: "B", portfolioRole: "constrained", horizonBandId: "near", estimatedCost: null, costBasisYear: null }],
    });
    const rows = parse(build({ fiscalConstraint }).slice(1));
    expect(rows[0][9]).toBe("Cost note");
    expect(rows.slice(1).map((row) => row[9])).toEqual(["", "", "not counted, because it is priced in 2040 dollars and spent in 2036", "", ""]);
  });

  it("writes only the header for a plan with no projects", () => {
    expect(parse(build({ links: [] }).slice(1))).toEqual([[...RTP_PROJECT_LIST_CSV_COLUMNS]]);
  });
});

describe("rtpProjectListCsvFilename", () => {
  const document = (title: string, timeZone: string | null) => ({
    cycle: { title } as never,
    linkedProjects: [],
    options: {
      horizonBands: [...BANDS].reverse(),
      transcriptions: {},
      calendar: timeZone ? ({ timeZone, source: "workspace_setting" } as const) : null,
      fiscalConstraint: null,
    },
  });
  // 8:10 pm Pacific on December 24.
  const now = new Date("2026-12-25T04:10:00.000Z");

  it("names the plan and the workspace's own calendar day", () => {
    expect(rtpProjectListCsvFilename(document("2050 Regional Plan — Draft", "America/Los_Angeles"), now)).toBe(
      "2050-regional-plan-draft-project-list-2026-12-24.csv"
    );
    expect(rtpProjectListCsvFilename(document("2050 Regional Plan — Draft", null), now)).toBe(
      "2050-regional-plan-draft-project-list-2026-12-25.csv"
    );
  });

  it("never yields a name a header cannot carry", () => {
    expect(rtpProjectListCsvFilename(document('"; rm ../x', "UTC"), now)).toBe("rm-x-project-list-2026-12-25.csv");
    expect(rtpProjectListCsvFilename(document("—", "UTC"), now)).toBe("plan-project-list-2026-12-25.csv");
    // An accented letter keeps its place in the word.
    expect(rtpProjectListCsvFilename(document("Cañon City Plan", "UTC"), now)).toBe(
      "canon-city-plan-project-list-2026-12-25.csv"
    );
  });
});
