/**
 * A PAGE DOES NOT DOWNLOAD CODE FOR A STEP THE PLANNER HAS NOT TAKEN.
 *
 * Found on December 24, 2026 by walking what each page's browser components
 * import. Three shapes of the same waste:
 *
 *   - A file reader behind an upload button. The project page carried the
 *     reader for GeoJSON, KML, KMZ and zipped shapefiles (75 KB of source) and
 *     a CSV parser, for planners who had not chosen a file. Both are now
 *     fetched when a file is chosen.
 *   - One small helper imported from a large module. The award close-out
 *     control took `formatCurrency` from the Grants page helpers, which import
 *     the report catalog, the modeling evidence readers and the crash evidence
 *     readers: 18 files and about 325 KB of source for a money formatter.
 *   - The RTP catalog took one packet status function from the report catalog,
 *     which put that catalog on every project page.
 *
 * This reads source and measures no download. `browserImports` follows server
 * files to each "use client" file and then every static import below it. An
 * `await import(…)` edge is not followed: the build puts that module in its
 * own file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { browserImports, SRC, staticImports } from "./helpers/static-imports";
import { stripSourceComments } from "./helpers/source-text";

function route(...files: string[]): Set<string> {
  return browserImports(files.map((file) => path.join(SRC, file)));
}

const PROJECT = route("app/(app)/projects/[projectId]/page.tsx", "app/(app)/projects/[projectId]/layout.tsx");
const GRANTS = route("app/(app)/grants/(overview)/page.tsx");

/** Controls that read a planner's file, and the reader each fetches when a file is chosen. */
const READERS_FETCHED_ON_USE = [
  { file: "components/corridor/CorridorUpload.tsx", reader: "@/lib/geo/spatial-file-import" },
  { file: "components/projects/project-shape-file-input.tsx", reader: "@/lib/geo/spatial-file-import" },
  { file: "components/projects/project-estimated-cost-editor.tsx", reader: "csv-parse/browser/esm/sync" },
];

describe("a page opens without code for a later step", () => {
  /** NEGATIVE CONTROL. A walk that found nothing would pass every check below. */
  it("finds the browser components these pages do open with", () => {
    for (const file of READERS_FETCHED_ON_USE.slice(1).map((entry) => entry.file)) expect(PROJECT, file).toContain(file);
    expect(PROJECT).toContain("components/projects/project-rtp-linker.tsx");
    expect(PROJECT).toContain("lib/rtp/catalog.ts");
    expect(PROJECT).toContain("lib/reports/packet-labels.ts");
    expect(PROJECT).toContain("lucide-react");
    expect(GRANTS).toContain("components/grants/funding-award-closeout-control.tsx");
    expect(GRANTS).toContain("lib/grants/award-currency.ts");
    expect(PROJECT.size).toBeGreaterThan(60);
    expect(GRANTS.size).toBeGreaterThan(60);
  });

  it.each(READERS_FETCHED_ON_USE)("$file fetches $reader when a file is chosen", ({ file, reader }) => {
    const full = path.join(SRC, file);
    expect(staticImports(full)).not.toContain(reader);
    expect(stripSourceComments(readFileSync(full, "utf8"))).toContain(`await import("${reader}")`);
  });

  it("keeps the file readers off the project page", () => {
    expect(PROJECT).not.toContain("lib/geo/spatial-file-import.ts");
    expect([...PROJECT].filter((specifier) => specifier.startsWith("csv-parse"))).toEqual([]);
  });

  it("keeps the report catalog off the project page", () => {
    expect(PROJECT).not.toContain("lib/reports/catalog.ts");
    expect(PROJECT).not.toContain("lib/reports/geography-figure.ts");
  });

  it("keeps the report catalog and the evidence readers off the Grants page", () => {
    for (const file of [
      "lib/grants/page-helpers.ts",
      "lib/grants/modeling-evidence.ts",
      "lib/reports/catalog.ts",
      "lib/models/verified-dual-demand-agreement.ts",
      "lib/safety/crash-evidence.ts",
    ]) {
      expect(GRANTS, file).not.toContain(file);
    }
  });
});
