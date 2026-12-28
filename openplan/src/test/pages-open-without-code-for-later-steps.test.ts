/**
 * A PAGE DOES NOT DOWNLOAD CODE FOR A STEP THE PLANNER HAS NOT TAKEN.
 *
 * Found in December 2026 by walking what each page's browser components import.
 * Three shapes of the same waste:
 *
 *   - Code behind a button or a closed tab. The project page carried the reader
 *     for map files and a CSV parser for planners who had not chosen a file. The
 *     Grants page carried the application workspace, the screening calculator
 *     and a text formatter for planners who had opened none of them.
 *   - One small helper imported from a large module. The award close-out
 *     control took `formatCurrency` from the Grants page helpers, which import
 *     the report catalog and the modeling and crash evidence readers. The RTP
 *     catalog took one packet status function from the report catalog.
 *   - A vocabulary kept beside its server checks. The new-project form listed
 *     statuses from a file that also builds the request schemas, which put the
 *     validation library on the Projects page.
 *
 * This reads source and measures no download. `browserImports` follows server
 * files to each "use client" file and then every static import below it. An
 * `import(…)` call is not followed: the build puts that module in its own file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { browserImports, SRC, staticImports } from "./helpers/static-imports";
import { stripSourceComments } from "./helpers/source-text";

function route(...files: string[]): Set<string> {
  return browserImports(files.map((file) => path.join(SRC, file)));
}

const PROJECTS = route("app/(app)/projects/page.tsx");
const PROJECT = route("app/(app)/projects/[projectId]/page.tsx", "app/(app)/projects/[projectId]/layout.tsx");
const GRANTS = route("app/(app)/grants/(overview)/page.tsx");

/** Where each deferred part is fetched, and the part. */
const FETCHED_ON_USE = [
  { file: "lib/geo/read-spatial-file.ts", part: "@/lib/geo/spatial-file-import" },
  { file: "components/projects/project-estimated-cost-editor.tsx", part: "csv-parse/browser/esm/sync" },
  { file: "components/grants/funding-opportunity-application-workspace.tsx", part: "@/components/grants/funding-opportunity-application-body" },
  { file: "components/grants/grants-bca-screening-section.tsx", part: "@/components/grants/bca-screening-body" },
  { file: "components/grants/funding-opportunity-narrative-draft-panel.tsx", part: "@/components/grants/narrative-draft-text" },
];

describe("a page opens without code for a later step", () => {
  /** NEGATIVE CONTROL. A walk that found nothing would pass every check below. */
  it("finds the browser components these pages do open with", () => {
    expect(PROJECTS).toContain("components/projects/project-workspace-creator.tsx");
    expect(PROJECTS).toContain("lib/projects/project-record-fields.ts");
    for (const file of [
      "components/projects/project-shape-file-input.tsx",
      "lib/geo/read-spatial-file.ts",
      "components/projects/project-estimated-cost-editor.tsx",
      "lib/rtp/catalog.ts",
      "lib/reports/packet-labels.ts",
      "zod",
    ]) expect(PROJECT, file).toContain(file);
    for (const file of [
      "components/grants/funding-opportunity-application-workspace.tsx",
      "components/grants/funding-opportunity-narrative-draft-panel.tsx",
      "components/grants/grants-bca-screening-section.tsx",
      "components/grants/funding-award-closeout-control.tsx",
      "lib/grants/award-currency.ts",
    ]) expect(GRANTS, file).toContain(file);
  });

  it.each(FETCHED_ON_USE)("$file fetches $part on use", ({ file, part }) => {
    const full = path.join(SRC, file);
    expect(staticImports(full)).not.toContain(part);
    expect(stripSourceComments(readFileSync(full, "utf8"))).toContain(`import("${part}")`);
  });

  it("keeps the validation library off the Projects page", () => {
    expect(PROJECTS).not.toContain("zod");
  });

  it("keeps the file readers and the report catalog off the project page", () => {
    expect(PROJECT).not.toContain("lib/geo/spatial-file-import.ts");
    expect(PROJECT).not.toContain("lib/reports/catalog.ts");
    expect([...PROJECT].filter((specifier) => specifier.startsWith("csv-parse"))).toEqual([]);
  });

  it("keeps closed workspaces, the formatter and the evidence readers off the Grants page", () => {
    for (const file of [
      "components/grants/funding-opportunity-application-body.tsx",
      "components/grants/bca-screening-body.tsx",
      "lib/bca/engine.ts",
      "marked",
      "lib/grants/page-helpers.ts",
      "lib/reports/catalog.ts",
      "lib/safety/crash-evidence.ts",
    ]) expect(GRANTS, file).not.toContain(file);
  });
});
