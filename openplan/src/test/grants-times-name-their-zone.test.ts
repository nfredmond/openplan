import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/**
 * Review of walk defects 260 and 263: saved benefit-cost versions, application
 * drafts, the ATP run and the grants.gov fetch time were formatted with
 * `toLocale…String`, which uses each reader's own clock and names no zone. Two
 * staff in different zones read different times for the same saved record.
 * These screens use the workspace calendar helpers instead
 * (`formatWorkspaceRecordTime` and its neighbours in `lib/time`).
 *
 * Blind category: this sees a date formatted in a Grants or Invoicing screen
 * file. A helper in `src/lib` that does the same is not caught here, and
 * neither is a `Date` held in a variable before `toLocaleString` is called.
 */
const FOLDERS = [
  "src/components/grants",
  "src/components/invoicing",
  "src/components/programs",
  "src/app/(app)/grants",
  "src/app/(app)/invoicing",
];
const READER_CLOCK = /new Date\([^)]*\)\s*\.toLocale\w*String\(|\.toLocale(?:Date|Time)String\(/g;

it("formats no Grants or Invoicing time on the reader's own clock", () => {
  const found = FOLDERS.flatMap((folder) =>
    (readdirSync(join(process.cwd(), folder), { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file))
      .flatMap((file) =>
        (readFileSync(join(process.cwd(), folder, file), "utf8").match(READER_CLOCK) ?? []).map(
          (match) => `${folder}/${file.replaceAll("\\", "/")}: ${match}`
        )
      )
  );
  expect(found).toEqual([]);
  // The pattern does see the shapes it is for.
  expect("new Date(v.created_at).toLocaleString(\"en-US\")".match(READER_CLOCK)).toHaveLength(1);
  expect("parsed.toLocaleDateString(\"en-US\", {})".match(READER_CLOCK)).toHaveLength(1);
  // A number grouped for reading is not a time.
  expect("max.toLocaleString(\"en-US\")".match(READER_CLOCK)).toBeNull();
});
