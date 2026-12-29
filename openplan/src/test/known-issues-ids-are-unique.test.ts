import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The register is two files. docs/ops/KNOWN_ISSUES.md holds what is open or
// accepted, one short row each. docs/ops/KNOWN_ISSUES_CLOSED.md holds closed
// rows and history. Both are edited by many parallel branches, and integration
// merges have twice kept both an old and a new copy of the same row (November 2:
// KI-2026-11-02-043 to -046 from two lanes, and KI-2026-08-31-013 to -015). A
// reader then cannot tell which disposition is current. One row per id, in one
// file.

const OPS = path.join(process.cwd(), "..", "docs", "ops");
const ID = String.raw`((?:KI|KL)-(?:\d{4}-\d{2}-\d{2}-)?\d{3})`;
const ROW_ID = new RegExp(String.raw`^\| ${ID} \|`);
// The closed file quotes the earlier, longer wording of a row that is still
// open. A quoted row is history, not a second row.
const QUOTED_ROW_ID = new RegExp(String.raw`^> \| ${ID} \|`);
// A row says what a user meets and what would fix it. Proof and history belong
// in the closed file. The longest row on December 29, 2026 was 446 characters.
const LONGEST_OPEN_ROW = 600;

function idsMatching(markdown: string, pattern: RegExp): string[] {
  return markdown.split("\n").flatMap((line) => pattern.exec(line)?.[1] ?? []);
}

function duplicateRowIds(markdown: string): string[] {
  const seen = new Map<string, number>();
  for (const id of idsMatching(markdown, ROW_ID)) seen.set(id, (seen.get(id) ?? 0) + 1);
  return [...seen].filter(([, count]) => count > 1).map(([id]) => id);
}

function rowIdsInBoth(open: string, closed: string): string[] {
  const closedIds = new Set(idsMatching(closed, ROW_ID));
  return [...new Set(idsMatching(open, ROW_ID))].filter((id) => closedIds.has(id));
}

function quotedIdsWithNoOpenRow(open: string, closed: string): string[] {
  const openIds = new Set(idsMatching(open, ROW_ID));
  return [...new Set(idsMatching(closed, QUOTED_ROW_ID))].filter((id) => !openIds.has(id));
}

function overlongRowIds(markdown: string, limit: number): string[] {
  return markdown.split("\n").flatMap((line) => (line.length > limit ? (ROW_ID.exec(line)?.[1] ?? []) : []));
}

describe("known-issue rows", () => {
  const open = readFileSync(path.join(OPS, "KNOWN_ISSUES.md"), "utf8");
  const closed = readFileSync(path.join(OPS, "KNOWN_ISSUES_CLOSED.md"), "utf8");
  const row = "| KI-2026-01-01-001 | Low | Open | x | y |";
  const other = "| KI-2026-01-01-002 | Low | Open | x | y |";

  it("reads the table rows it is meant to check", () => {
    expect(idsMatching(open, ROW_ID).length).toBeGreaterThan(100);
    expect(idsMatching(closed, ROW_ID).length).toBeGreaterThan(150);
    expect(idsMatching(closed, QUOTED_ROW_ID).length).toBeGreaterThan(100);
  });

  it("has one row per id in each file", () => {
    expect(duplicateRowIds(open)).toEqual([]);
    expect(duplicateRowIds(closed)).toEqual([]);
  });

  it("has no id that is a row in both files", () => {
    expect(rowIdsInBoth(open, closed)).toEqual([]);
  });

  it("quotes earlier wording in the closed file only for rows that are still open", () => {
    expect(quotedIdsWithNoOpenRow(open, closed)).toEqual([]);
  });

  it("keeps each open row short", () => {
    expect(overlongRowIds(open, LONGEST_OPEN_ROW)).toEqual([]);
  });

  it("names an id that appears twice", () => {
    expect(duplicateRowIds(`${row}\n${other}\n${row}`)).toEqual(["KI-2026-01-01-001"]);
  });

  it("names an id that is a row in both files, and lets a quoted row pass", () => {
    expect(rowIdsInBoth(`${row}\n${other}`, `${other}\n> ${row}`)).toEqual(["KI-2026-01-01-002"]);
  });

  it("names a quoted row whose id is no longer open", () => {
    expect(quotedIdsWithNoOpenRow(row, `> ${row}\n> ${other}`)).toEqual(["KI-2026-01-01-002"]);
  });

  it("names an open row that has grown long, and reads the older three-digit ids", () => {
    expect(overlongRowIds(`${row}\n| KI-007 | Low | Open | ${"x".repeat(40)} | y |`, 50)).toEqual(["KI-007"]);
  });
});
